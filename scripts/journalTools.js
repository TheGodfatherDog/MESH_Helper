// scripts/journalTools.js

window.initJournalTools = function () {
    const getApiBase = () => (typeof getMeshApiBase === "function" ? getMeshApiBase() : (window.getMeshApiBase ? window.getMeshApiBase() : window.location.origin));
    console.log('[МЭШ][journalTools] 🚀 Глобальная инициализация расширения.');

    // --- УТИЛИТЫ И КЭШ ---
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    const logCL = (...a) => console.log('[МЭШ][journalTools][classLists]', ...a);
    const logMV = (...a) => console.log('[МЭШ][journalTools][marksValidator]', ...a);

    let lastGroupId = null;
    let lastResolvedAid = null;
    let schoolRounding = null;
    let schoolRoundingAid = null;
    let classCache = { groupId: null, aid: null, classUnitId: null, className: "", mentorName: "", groupData: null, profiles: [], absentIds: [], isLoaded: false, isLoading: false, promise: null, classLevelId: null };
    let rouletteState = { groupId: null, participants: [], excluded: [], manualExcluded: new Set(), currentRotation: 0, isSpinning: false };
    let schoolCatalogCache = {
        profileId: null,
        schoolId: null,
        myFio: "",
        isLoaded: false,
        isLoading: false,
        failCount: 0,
        disabled: false,
        promise: null,
        teacherMap: new Map()
    };
    const mentorLoading = new Set();
    const mentorResolved = new Map();
    
    let valCfg = null;
    let valState = { mode: null, running: false, abort: false, sig: "" };
    let valCache = { grp: null };
    let cellMarksCache = {}, isMuted = false;

    let advancedToolsOn = false;
    let changesCfg = { isActive: false };
    let changesState = { groupId: null, loading: false, loaded: false, logsLoading: false, abortCtrl: null, cellMap: new Map(), cellByLesson: new Map(), lessonCellMap: new Map(), lessonDates: new Map(), statusText: "", lastLogSig: "" };

    const getSuperscript = w => (typeof getMeshSup === 'function' ? getMeshSup(w) : `^${w}`);

    const chunkArray = (arr, size) => Array.from({ length: Math.ceil(arr.length / size) }, (_, i) => arr.slice(i * size, i * size + size).join(', ')).join(',\n  ');

    // ЕДИНЫЙ ГЕНЕРАТОР МОДАЛЬНЫХ ОКОН
    const createModal = (width, html, overflowY = 'auto') => {
        document.querySelectorAll('.mshhlpr-modal-overlay').forEach(el => el.remove());
        const ov = document.createElement('div'); 
        ov.className = 'mshhlpr-modal-overlay';
        ov.innerHTML = `<div class="mshhlpr-modal-content" style="width:${width}; max-width:95vw; max-height:90vh; display:flex; flex-direction:column; padding:0; overflow-y:${overflowY};">${html}</div>`;
        document.body.appendChild(ov);
        const close = () => ov.remove();
        ov.addEventListener('click', e => { if (e.target === ov) close(); });
        const closeBtn = ov.querySelector('.mshhlpr-modal-close');
        if (closeBtn) closeBtn.onclick = close;
        return { ov, close };
    };

    const getTestId = el => el?.getAttribute('data-test-id') || el?.getAttribute('data-test-component') || '';

    let isFetchingStacked = false;

    async function preloadStackedMarks() {
        if (isFetchingStacked || isEcJournal()) return;
        const gId = getGroupId();
        const cells = Array.from(document.querySelectorAll('div[data-test-id^="markCell-"]:has(svg), div[data-test-component^="markCell-"]:has(svg)'))
            .filter(c => !(getTestId(c) in cellMarksCache) && /[2-5]/.test(c.textContent));
        if (!gId || !cells.length) return;
        isFetchingStacked = true;

        try {
            const stIds = [...new Set(cells.map(c => getTestId(c).match(/markCell-(\d+)_/)?.[1]).filter(Boolean))];
            const h = await getHeaders();
            const r = await fetch(`${getApiBase()}/api/ej/core/teacher/v1/marks?group_ids=${gId}&student_profile_ids=${stIds.join(',')}&per_page=1000&page=1`, { headers: { ...h, "x-mes-subsystem": "journalw" } });
            const list = r.ok ? await r.json() : [];

            cells.forEach(c => {
                const id = getTestId(c), [, sId, lId, cfId] = id.match(/markCell-(\d+)_(\d+)(?:_(\d+))?/) || [];
                const m = (Array.isArray(list) ? list : []).filter(x => !x.deleted_by && !x.deleted_at && !(typeof isMeshActivePoint === 'function' && isMeshActivePoint(x)) && String(x.student_profile_id) === sId && String(x.schedule_lesson_id) === lId && (!cfId || String(x.control_form_id) === cfId) && !isNaN(parseInt(x.name)));
                cellMarksCache[id] = m.length ? m.map(x => ({ val: +x.name, weight: +x.weight || 1 })) : false;
            });

            valState.sig = "";
            highlights();
            const sb = document.getElementById('mshhlpr-sidebar-body');
            if (sb && getGroupId() === gId) await marksValidator(sb, gId);
        } catch (e) {
            logMV('Ошибка сдвоенных оценок:', e?.message || e);
        } finally {
            isFetchingStacked = false;
        }
    }

    const getWeightedMarks = (row) => {
        let needPreload = false;
        const res = Array.from(row.querySelectorAll('.R4p7ZXgwQ59R96TEeVm3')).filter(e =>
            !e.closest('div[data-test-id*="final"], div[data-test-component*="final"], td[class*="final"]') && !isNaN(parseInt(e.textContent))
        ).flatMap(e => {
            const val = +e.textContent.trim(), cell = e.closest('div[data-test-id*="markCell"], div[data-test-component*="markCell"]');
            if (!cell) return [{ val, weight: 1 }];
            const cellId = getTestId(cell);
            const wSpan = Array.from(cell.querySelectorAll('span')).find(s => s !== e && /^\d+$/.test(s.textContent.trim()));
            const weight = wSpan ? (+wSpan.textContent.trim() || 1) : 1;

            if (cellId && cell.querySelector('svg')) {
                if (cellMarksCache[cellId]) return cellMarksCache[cellId];
                if (!(cellId in cellMarksCache)) needPreload = true;
            }
            return [{ val, weight }];
        });
        if (needPreload) preloadStackedMarks();
        return res;
    };

    const isEcJournal = () => Boolean(window.MeshEcApi?.isEcJournalUrl(location.href));
    const getGroupId = () => (isEcJournal() ? location.href.match(/\/group\/(\d+)/)?.[1] : null)
        || location.href.match(/\/journal\/(?:[a-zA-Z-]+\/)?(\d+)/)?.[1]
        || location.href.match(/\/(?:ec_journal|extracurricular)\/(?:[a-zA-Z-]+\/)?(\d+)/)?.[1];
    
    async function ensureRoundingLoaded(aid) {
        const targetAid = String(aid || lastResolvedAid || '14');
        if (schoolRounding && schoolRoundingAid === targetAid) return schoolRounding;
        if (typeof getMeshSchoolRounding === 'function') {
            schoolRounding = await getMeshSchoolRounding(schoolCatalogCache.schoolId || null, targetAid);
            schoolRoundingAid = targetAid;
        }
        return schoolRounding;
    }

    function calcRoundMark(avg) {
        if (typeof roundMeshMark === 'function') return roundMeshMark(avg, schoolRounding);
        return avg <= 2.5 ? 2 : avg <= 3.5 ? 3 : avg <= 4.5 ? 4 : 5;
    }

    function getRoundingLegend() {
        const t = typeof getMeshMarkThresholds === 'function'
            ? getMeshMarkThresholds(schoolRounding)
            : { max2: 2.50, min3: 2.51, max3: 3.50, min4: 3.51, max4: 4.50, min5: 4.51 };
        const f = n => Number(n).toFixed(2).replace('.', ',');
        return `  - до ${f(t.max2)} => 2\n  - от ${f(t.min3)} до ${f(t.max3)} => 3\n  - от ${f(t.min4)} до ${f(t.max4)} => 4\n  - от ${f(t.min5)} => 5`;
    }

    async function getHeaders() {
        const auth = (typeof getMeshAuthSession === 'function') ? await getMeshAuthSession() : null;
        let token = auth?.token, profileId = auth?.profileId, aid = auth?.aid;
        if (!token) throw new Error('Сессионные токены не найдены');
        if (!profileId && typeof getMeshSessionInfo === 'function') {
            const info = await getMeshSessionInfo({ token });
            profileId = info?.profileId || '';
        }

        const finalAid = (typeof resolveMeshAcademicYearId === 'function')
            ? await resolveMeshAcademicYearId(aid)
            : (aid || new URLSearchParams(location.search).get('academic_year_id') || "14");

        if (lastResolvedAid && lastResolvedAid !== finalAid) {
            classCache = { groupId: null, aid: null, classUnitId: null, className: "", mentorName: "", groupData: null, profiles: [], absentIds: [], isLoaded: false, isLoading: false, promise: null, classLevelId: null };
            mentorResolved.clear();
            classLoadRetry.forEach(v => clearTimeout(v.timerId));
            classLoadRetry.clear();
            csCache.clear();
            valState.sig = "";
            schoolRounding = null;
            schoolRoundingAid = null;
        }
        lastResolvedAid = finalAid;

        const h = { 
            "authorization": `Bearer ${token}`, 
            "profile-id": String(profileId || ""), 
            "x-mes-hostid": "9", 
            "x-mes-roleid": "9", 
            "content-type": "application/json",
            "aid": String(finalAid)
        };
        return h;
    }

    // --- АКТУАЛИЗАЦИЯ ОТСУТСТВУЮЩИХ НА СЕГОДНЯ ---
    async function fetchTodayAttendances(groupId) {
        if (!groupId) return classCache.absentIds || [];
        try {
            const h = await getHeaders();
            const targetAid = h.aid;
            const dt = new Date();
            const todayRu = `${String(dt.getDate()).padStart(2, '0')}.${String(dt.getMonth() + 1).padStart(2, '0')}.${dt.getFullYear()}`;
            const todayIso = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
            const isToday = dStr => (dStr === todayRu || dStr === todayIso);

            if (isEcJournal() && window.MeshEcApi) {
                const [ecAtt, todayEcLessons] = await Promise.all([
                    window.MeshEcApi.fetchAttendances({ apiBase: getApiBase(), ecGroupId: groupId, dateFrom: todayIso, dateTo: todayIso, headers: h }).catch(() => []),
                    window.MeshEcApi.loadSchedule({ apiBase: getApiBase(), aid: targetAid, from: todayIso, to: todayIso, headers: h }).catch(() => [])
                ]);
                const todayItemIds = new Set(
                    (Array.isArray(todayEcLessons) ? todayEcLessons : [])
                        .filter(l => !l.group_id || String(l.group_id) === String(groupId))
                        .map(l => Number(l.id))
                        .filter(Boolean)
                );
                const ecIds = [...new Set(
                    (Array.isArray(ecAtt) ? ecAtt : [])
                        .filter(i => (i.ec_schedule_item_id && todayItemIds.has(Number(i.ec_schedule_item_id))) || (i.date && isToday(i.date)))
                        .map(i => String(i.student_profile_id))
                )];
                if (String(classCache.groupId) === String(groupId)) {
                    classCache.absentIds = ecIds;
                }
                return classCache.absentIds;
            }

            const lvl = classCache.classLevelId || classCache.profiles.find(p => p.classLevelId)?.classLevelId;
            const lvlParam = lvl ? `&class_level_id=${lvl}` : '';

            const attRes = await fetch(`${getApiBase()}/api/ej/core/teacher/v1/attendances?group_ids=${groupId}${lvlParam}&academic_year_id=${targetAid}&start_at=${todayRu}&stop_at=${todayRu}&page=1&per_page=200`, {
                headers: { ...h, "aid": targetAid, "x-mes-subsystem": "journalw" }
            });

            if (attRes.ok) {
                const attRaw = await attRes.json();
                const att = Array.isArray(attRaw) ? attRaw : (attRaw?.attendances || attRaw?.data || []);
                const ids = [...new Set(
                    att
                        .filter(i => i && i.student_profile_id && (!i.date || isToday(i.date)))
                        .map(i => String(i.student_profile_id))
                )];
                if (String(classCache.groupId) === String(groupId)) {
                    classCache.absentIds = ids;
                }
            }
        } catch (e) {
            console.log('[МЭШ][journalTools] Ошибка фонового обновления посещаемости:', e?.message || e);
        }
        return classCache.absentIds;
    }

    // --- ФОНОВАЯ ЗАГРУЗКА КЛАССА ---
    const classLoadRetry = new Map();

    async function ensureClassLoaded(groupId) {
        if (!groupId) return;
        if (classCache.groupId === groupId && classCache.isLoading && classCache.promise) {
            return classCache.promise;
        }
        if (classCache.groupId === groupId && classCache.isLoaded && classCache.aid === lastResolvedAid) {
            return;
        }
        const retryInfo = classLoadRetry.get(groupId);
        if (retryInfo && (Date.now() < retryInfo.nextRetryAt || retryInfo.attempts >= 3)) {
            return;
        }

        classCache = { groupId, aid: lastResolvedAid, classUnitId: null, className: "", mentorName: (classCache.groupId === groupId ? classCache.mentorName : ""), groupData: null, profiles: [], absentIds: [], isLoaded: false, isLoading: true, promise: null, classLevelId: null };

        classCache.promise = (async () => {
            let fetchFailed = false;
            try {
                const h = await getHeaders();
                classCache.aid = h.aid;
                const ecMode = isEcJournal();
                if (!ecMode) ensureRoundingLoaded(h.aid).then(() => highlights()).catch(() => {});

                let d = null;
                if (ecMode && window.MeshEcApi) {
                    d = await window.MeshEcApi.fetchGroupById({ apiBase: getApiBase(), groupId, headers: h });
                } else {
                    const gRes = await fetch(`${getApiBase()}/api/ej/plan/teacher/v1/groups/${groupId}`, { headers: { ...h, "x-mes-subsystem": "journalw" } });
                    if (gRes.ok) d = await gRes.json();
                    else if (window.MeshEcApi) d = await window.MeshEcApi.fetchGroupById({ apiBase: getApiBase(), groupId, headers: h });
                    if (!d) fetchFailed = true;
                }
                d = d || {};
                classCache.groupData = d;
                classCache.classUnitId = d.class_unit_id || d.class_unit?.id || d.class_unit_ids?.[0] || null;
                classCache.className = d.class_unit_name || d.name || "";

                const rawList = [];
                const sIds = Array.isArray(d.student_ids) ? d.student_ids.filter(Boolean) : [];
                if (sIds.length > 0) {
                    for (let i = 0; i < sIds.length; i += 100) {
                        const chunk = sIds.slice(i, i + 100);
                        const res = await fetch(`${getApiBase()}/api/ej/core/teacher/v1/student_profiles?ids=${chunk.join(',')}&academic_year_id=${h.aid}&with_user_info=true&with_mentors=true&with_parents=true&with_attendances_count=true&with_archived_groups=true&per_page=150`, {
                            headers: { ...h, "x-mes-subsystem": "teacherweb" }
                        });
                        if (res.ok) {
                            const json = await res.json();
                            const arr = Array.isArray(json) ? json : (json?.student_profiles || json?.data || []);
                            rawList.push(...arr);
                        } else {
                            fetchFailed = true;
                        }
                    }
                } else {
                    const archRes = await fetch(`${getApiBase()}/api/ej/core/teacher/v1/student_profiles?group_ids=${groupId}&academic_year_id=${h.aid}&with_user_info=true&with_mentors=true&with_parents=true&with_attendances_count=true&with_archived_groups=true&per_page=150`, {
                        headers: { ...h, "x-mes-subsystem": "teacherweb" }
                    });
                    if (archRes.ok) {
                        const archList = await archRes.json();
                        const arr = Array.isArray(archList) ? archList : (archList?.student_profiles || archList?.data || []);
                        rawList.push(...arr);
                    } else {
                        fetchFailed = true;
                    }
                }

                if (!d.id && rawList.length === 0) fetchFailed = true;

                console.log('[МЭШ][journalTools][API] Пакетная загрузка профилей класса (1 запрос вместо N):', { groupId, count: rawList.length });

                const profs = rawList.map(pData => {
                    const p = pData.user || pData.person || pData;
                    if (!classCache.classUnitId && pData?.class_unit?.id) classCache.classUnitId = pData.class_unit.id;
                    if ((!classCache.className || (ecMode && d.class_unit_ids?.length === 1)) && pData?.class_unit?.name) {
                        classCache.className = pData.class_unit.name;
                    }
                    if (!classCache.mentorName) {
                        const m = findMentorInList(pData.mentors)
                            || findMentorInList(pData.class_unit?.mentors)
                            || findMentorInList(pData.curators)
                            || findMentorInList(pData.mentor);
                        if (m) classCache.mentorName = m;
                    }
                    return p?.last_name ? {
                        id: pData.id,
                        name: `${p.last_name} ${p.first_name} ${p.middle_name || ''}`.trim(),
                        shortName: `${p.last_name} ${p.first_name}`.trim(),
                        classLevelId: pData.class_unit?.class_level_id || d.class_level_id,
                        birthDate: p.birth_date || null,
                        raw: pData
                    } : null;
                }).filter(Boolean);

                profs.sort((a, b) => a.name.localeCompare(b.name));
                classCache.profiles = profs;
                classCache.absentIds = [];

                const lvl = profs.find(p => p.classLevelId)?.classLevelId || d.class_level_id || d.class_level_ids?.[0];
                classCache.classLevelId = lvl;
                if (lvl || ecMode) {
                    await fetchTodayAttendances(groupId);
                }

                if (!fetchFailed) {
                    const prev = classLoadRetry.get(groupId);
                    if (prev?.timerId) clearTimeout(prev.timerId);
                    classLoadRetry.delete(groupId);
                    classCache.isLoaded = true;
                }
            } catch (e) {
                fetchFailed = true;
                logCL('Ошибка списков:', e?.message || e);
            } finally {
                if (fetchFailed) {
                    const prev = classLoadRetry.get(groupId);
                    if (prev?.timerId) clearTimeout(prev.timerId);
                    const attempts = (prev?.attempts || 0) + 1;
                    if (attempts >= 3) {
                        classLoadRetry.delete(groupId);
                        classCache.isLoaded = true;
                    } else {
                        const delay = attempts === 1 ? 1200 : 3000;
                        const timerId = setTimeout(() => {
                            if (getGroupId() === groupId) syncJournalUi(groupId);
                        }, delay);
                        classLoadRetry.set(groupId, { attempts, nextRetryAt: Date.now() + delay, timerId });
                        classCache.isLoaded = false;
                    }
                }
                classCache.isLoading = false;
            }
        })();

        return classCache.promise;
    }

    // --- 1. ПАНЕЛЬ UI И АДАПТИВНЫЙ САЙДБАР ---
    let sbGeoRaf = 0;
    const sbObserved = new WeakSet();
    const sbResizeObs = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => scheduleSidebarGeometry()) : null;

    const getJournalBoard = () => document.querySelector('.GMR0YmfCRS7L64NE4EFF')
        || (isEcJournal() ? document.querySelector('main[class*="JR_Journal--"], [class*="JR_Journal--"]') : null);

    function syncSidebarGeometry() {
        const board = getJournalBoard();
        const sidebar = document.getElementById('mshhlpr-journal-sidebar');
        if (!board || !sidebar || sidebar.classList.contains('mshhlpr-sidebar-collapsed')) return;

        const baseW = Math.round(Math.min(270, Math.max(225, window.innerWidth * 0.16)));
        const basePad = `${baseW + 24}px`;
        if (board.style.getPropertyValue('--msh-sb-pad') !== basePad) board.style.setProperty('--msh-sb-pad', basePad);

        const boardRect = board.getBoundingClientRect();
        let maxLeftRight = 0;
        for (const child of board.children) {
            if (child === sidebar) continue;
            const r = child.getBoundingClientRect();
            if (r.width > 0 && r.height > 0 && r.right > maxLeftRight) maxLeftRight = r.right;
        }

        const availableW = maxLeftRight > boardRect.left + 50 ? Math.floor(boardRect.right - maxLeftRight - 31) : baseW;
        const maxW = Math.max(baseW, Math.min(availableW, 640));

        let neededW = baseW;
        const csBody = document.getElementById('msh-cs-b');
        if (csBody && csBody.style.display !== 'none') {
            sidebar.querySelectorAll('.msh-cs-sub-text').forEach(el => {
                const spanW = Math.ceil(el.getBoundingClientRect().width);
                const roomW = Math.ceil(el.closest('.msh-cs-row-top')?.querySelector('.msh-cs-room')?.getBoundingClientRect().width || 0);
                const rowNeed = spanW + roomW + 90;
                if (rowNeed > neededW) neededW = rowNeed;
            });
        }

        const targetW = `${Math.max(baseW, Math.min(neededW, maxW))}px`;
        const boardTop = Math.max(0, boardRect.top);
        const maxH = `${Math.max(240, Math.floor(Math.min(boardRect.height - 24, window.innerHeight - boardTop - 28)))}px`;

        const widthChanged = sidebar.style.getPropertyValue('--msh-sb-w') !== targetW;
        if (widthChanged) sidebar.style.setProperty('--msh-sb-w', targetW);
        if (sidebar.style.getPropertyValue('--msh-sb-max-h') !== maxH) sidebar.style.setProperty('--msh-sb-max-h', maxH);

        if (widthChanged) {
            const el = document.getElementById('mshhlpr-mentor-name');
            if (el?.parentElement) {
                let maxW = el.parentElement.clientWidth - 24, size = 16; el.style.fontSize = size + 'px';
                while (el.scrollWidth > maxW && size > 10) el.style.fontSize = (size -= 0.5) + 'px';
            }
        }
    }

    function scheduleSidebarGeometry() {
        if (sbGeoRaf) return;
        sbGeoRaf = requestAnimationFrame(() => {
            sbGeoRaf = 0;
            syncSidebarGeometry();
        });
    }

    function modalWindows() {
        const autoFitText = el => {
            if (!el?.parentElement) return;
            let maxW = el.parentElement.clientWidth - 24, size = 16; el.style.fontSize = size + 'px';
            while (el.scrollWidth > maxW && size > 10) el.style.fontSize = (size -= 0.5) + 'px';
        };

        const board = getJournalBoard();
        if (!board) return null;
        board.classList.add('mshhlpr-journal-board');
        if (getComputedStyle(board).position === 'static') board.style.position = 'relative';

        // 🎯 ТОЧЕЧНЫЙ ФИКС СКРОЛЛА, СВОРАЧИВАНИЯ И ДИНАМИЧЕСКОЙ ШИРИНЫ
        if (!document.getElementById('mshhlpr-sidebar-scroll-fix')) {
            const fix = document.createElement('style');
            fix.id = 'mshhlpr-sidebar-scroll-fix';
            fix.textContent = `
                .mshhlpr-journal-board.mshhlpr-has-sidebar-expanded{min-height:calc(100vh - 140px)!important;padding-right:var(--msh-sb-pad,clamp(245px,20vw,340px))!important;transition:padding-right .25s cubic-bezier(.4,0,.2,1)!important}
                .mshhlpr-journal-board.mshhlpr-has-sidebar-collapsed{padding-right:0!important}
                #mshhlpr-journal-sidebar.mshhlpr-sidebar-expanded{width:var(--msh-sb-w,clamp(230px,19vw,320px))!important;height:auto!important;max-height:var(--msh-sb-max-h,calc(100vh - 155px))!important;display:flex!important;flex-direction:column!important;border-radius:14px!important}
                #mshhlpr-journal-sidebar.mshhlpr-sidebar-expanded #mshhlpr-sidebar-expanded-content{height:100%!important;max-height:100%!important;min-height:0!important;display:flex!important;flex-direction:column!important;overflow:hidden!important}
                #mshhlpr-journal-sidebar.mshhlpr-sidebar-expanded #mshhlpr-sidebar-collapsed-content{display:none!important}
                #mshhlpr-journal-sidebar.mshhlpr-sidebar-collapsed{width:44px!important;height:44px!important;min-height:44px!important;max-height:44px!important;border-radius:50%!important;cursor:pointer!important;overflow:hidden!important;padding:0!important}
                #mshhlpr-journal-sidebar.mshhlpr-sidebar-collapsed #mshhlpr-sidebar-expanded-content{display:none!important;pointer-events:none!important}
                #mshhlpr-journal-sidebar.mshhlpr-sidebar-collapsed #mshhlpr-sidebar-collapsed-content{display:flex!important;align-items:center!important;justify-content:center!important;width:44px!important;height:44px!important;font-size:20px!important;background:var(--mshhlpr-primary-gradient)!important;cursor:pointer!important;user-select:none!important;pointer-events:auto!important}
                #mshhlpr-journal-sidebar #mshhlpr-sidebar-body{flex:1 1 auto!important;min-height:0!important;max-height:none!important;overflow-y:auto!important;overflow-x:hidden!important;scrollbar-width:thin!important}
                #mshhlpr-journal-sidebar #mshhlpr-sidebar-body::-webkit-scrollbar{width:5px}
                #mshhlpr-journal-sidebar #mshhlpr-sidebar-body::-webkit-scrollbar-thumb{background-color:#cbd5e1;border-radius:4px}
                @media (max-height:860px){#mshhlpr-journal-sidebar #mshhlpr-sidebar-header{padding:6px 12px!important;min-height:28px!important;height:28px!important}#mshhlpr-journal-sidebar #mshhlpr-sidebar-body{padding:8px 10px!important;gap:6px!important}#mshhlpr-journal-sidebar #mshhlpr-mentor-widget{padding:6px 10px!important}#mshhlpr-journal-sidebar .msh-widget-title{margin-bottom:2px!important}#mshhlpr-journal-sidebar #mshhlpr-tools-widget button{padding:4px 8px!important}#mshhlpr-journal-sidebar #mesh-validator-ui,#mshhlpr-journal-sidebar #mesh-changes-ui,#mshhlpr-journal-sidebar #msh-cs-w{margin-top:4px!important;padding-top:6px!important}}
                .msh-cs-table{width:100%!important;table-layout:fixed!important;border-collapse:collapse!important;font-size:11px!important;line-height:1.15!important}
                .msh-cs-table td{vertical-align:top!important;box-sizing:border-box!important}
                .msh-cs-table tr:not(:last-child) td{border-bottom:1px solid #cbd5e1!important}
                .msh-cs-col-num{width:16px!important;padding:4px 2px!important;text-align:left!important;font-weight:800!important;color:#475569!important;white-space:nowrap!important}
                .msh-cs-col-time{width:34px!important;padding:4px 3px 4px 0!important;text-align:left!important;font-size:9.5px!important;color:#64748b!important;font-family:monospace!important;white-space:nowrap!important;letter-spacing:-.3px!important}
                .msh-cs-col-info{width:auto!important;padding:4px 2px 4px 0!important;overflow:hidden!important}
                .msh-cs-row-top{display:flex!important;align-items:center!important;justify-content:space-between!important;gap:4px!important;width:100%!important;min-width:0!important}
                .msh-cs-sub-wrap{flex:1 1 0%!important;min-width:0!important;overflow:hidden!important;white-space:nowrap!important;text-overflow:ellipsis!important;font-weight:700!important;color:#1e293b!important}
                .msh-cs-sub-text{display:inline!important}
                @keyframes mshCsMarquee{0%,10%{transform:translateX(0)}90%,100%{transform:translateX(var(--msh-marquee-dist,0px))}}
                .msh-cs-sub-wrap.msh-is-scrolling{text-overflow:clip!important}
                .msh-cs-sub-wrap.msh-is-scrolling .msh-cs-sub-text{display:inline-block!important;animation:mshCsMarquee var(--msh-marquee-dur,2.5s) ease-in-out infinite alternate!important}
                .msh-cs-room{flex:0 0 auto!important;font-size:9px!important;font-weight:700!important;background:#f1f5f9!important;border:1px solid #cbd5e1!important;padding:0 3px!important;border-radius:3px!important;white-space:nowrap!important;color:#334155!important}
                .msh-cs-date-btn{display:inline-flex!important;align-items:center!important;color:#2563eb!important;text-decoration:underline!important;text-underline-offset:2px!important;padding:0 2px!important;border-radius:3px!important;cursor:pointer!important}
                .msh-cs-date-btn:hover{background:#eff6ff!important}
                .msh-cs-days{display:none!important;grid-template-columns:repeat(7,1fr)!important;gap:2px!important;margin-top:5px!important;padding:3px!important;background:#f8fafc!important;border:1px solid #e2e8f0!important;border-radius:6px!important}
                .msh-cs-days.open{display:grid!important}
                .msh-cs-day{display:flex!important;flex-direction:column!important;align-items:center!important;padding:3px 1px!important;border:1px solid transparent!important;border-radius:4px!important;background:transparent!important;cursor:pointer!important;font-size:9.5px!important;line-height:1.15!important;color:#334155!important}
                .msh-cs-day:hover{background:#e2e8f0!important}
                .msh-cs-day.is-today{border-color:#2e7d32!important;color:#2e7d32!important;font-weight:700!important}
                .msh-cs-day.is-selected{background:#2563eb!important;border-color:#2563eb!important;color:#fff!important;font-weight:700!important}
            `;
            document.head.appendChild(fix);
        }

        const toggleSidebar = (collapse) => {
            const el = document.getElementById('mshhlpr-journal-sidebar');
            const curBoard = document.querySelector('.GMR0YmfCRS7L64NE4EFF');
            if (!el || !curBoard) return;

            el.classList.toggle('mshhlpr-sidebar-collapsed', collapse); 
            el.classList.toggle('mshhlpr-sidebar-expanded', !collapse);
            
            curBoard.classList.toggle('mshhlpr-has-sidebar-expanded', !collapse);
            curBoard.classList.toggle('mshhlpr-has-sidebar-collapsed', collapse);

            el.classList.add('mshhlpr-sidebar-transition'); 
            sessionStorage.setItem('mshhlpr_sidebar_collapsed', collapse);
            if (!collapse) scheduleSidebarGeometry();
        };

        let sidebar = document.getElementById('mshhlpr-journal-sidebar');
        if (!sidebar) {
            const isC = sessionStorage.getItem('mshhlpr_sidebar_collapsed') === 'true';
            sidebar = document.createElement('div');
            sidebar.id = 'mshhlpr-journal-sidebar';
            sidebar.className = `mshhlpr-sidebar-container ${isC ? 'mshhlpr-sidebar-collapsed' : 'mshhlpr-sidebar-expanded'}`;

            sidebar.innerHTML = `
                <div id="mshhlpr-sidebar-expanded-content">
                    <div id="mshhlpr-sidebar-header" class="mshhlpr-universal-toggle-btn" title="Свернуть панель">
                        <span class="mshhlpr-universal-toggle-text">🛠️ Помогатор</span>
                        <span style="color:#fff;font-weight:700;font-size:11px">▼</span>
                    </div>
                    <div id="mshhlpr-sidebar-body"></div>
                </div>
                <div id="mshhlpr-sidebar-collapsed-content" title="Развернуть Помогатор">🛠️</div>`;
            
            board.appendChild(sidebar);
            requestAnimationFrame(() => requestAnimationFrame(() => sidebar.classList.add('mshhlpr-sidebar-transition')));
            sidebar.addEventListener('transitionend', e => e.propertyName === 'width' && sidebar.classList.contains('mshhlpr-sidebar-expanded') && autoFitText(document.getElementById('mshhlpr-mentor-name')));
            
            document.getElementById('mshhlpr-sidebar-header').onclick = e => {
                e.stopPropagation();
                toggleSidebar(true);
            };
            document.getElementById('mshhlpr-sidebar-collapsed-content').onclick = e => {
                e.stopPropagation();
                toggleSidebar(false);
            };
            sidebar.onclick = e => {
                if (sidebar.classList.contains('mshhlpr-sidebar-collapsed')) {
                    e.stopPropagation();
                    toggleSidebar(false);
                }
            };
        }

        // Всегда синхронизируем родительский контейнер журнала (при смене класса React сбрасывает его классы)
        if (sidebar.parentElement !== board) board.appendChild(sidebar);
        const isCollapsedNow = sidebar.classList.contains('mshhlpr-sidebar-collapsed');
        board.classList.toggle('mshhlpr-has-sidebar-expanded', !isCollapsedNow);
        board.classList.toggle('mshhlpr-has-sidebar-collapsed', isCollapsedNow);

        if (sbResizeObs) {
            if (!sbObserved.has(board)) { sbObserved.add(board); sbResizeObs.observe(board); }
            for (const child of board.children) {
                if (child !== sidebar && !sbObserved.has(child)) { sbObserved.add(child); sbResizeObs.observe(child); }
            }
        }
        if (!window.__mshSbResizeBind) {
            window.__mshSbResizeBind = true;
            window.addEventListener('resize', scheduleSidebarGeometry);
        }
        scheduleSidebarGeometry();

        return { body: document.getElementById('mshhlpr-sidebar-body'), autoFitText };
    }

    // --- 2. КЛАССНЫЙ РУКОВОДИТЕЛЬ ---
    function extractMentorName(obj) {
        if (!obj) return null;
        if (typeof obj === 'string') {
            const s = obj.trim();
            return (s && s !== 'Не назначен' && s !== '—') ? s : null;
        }
        const u = obj.user || obj.person || obj;
        const fn = u.full_name || u.name || ([u.last_name, u.first_name, u.middle_name].filter(Boolean).join(' ').trim());
        return (fn && fn !== 'Не назначен' && fn !== '—') ? fn : null;
    }

    function findMentorInList(list) {
        if (!list) return null;
        const arr = Array.isArray(list) ? list : [list];
        for (let i = 0; i < arr.length; i++) {
            const name = extractMentorName(arr[i]);
            if (name) return name;
        }
        return null;
    }

    async function loadSchoolTeachersCatalog(h) {
        const auth = (typeof getMeshAuthSession === 'function') ? await getMeshAuthSession() : null;
        const token = auth?.token;
        const profileId = auth?.profileId;

        if (schoolCatalogCache.profileId && profileId && String(profileId) !== String(schoolCatalogCache.profileId)) {
            schoolCatalogCache.schoolId = null;
            schoolCatalogCache.myFio = "";
            schoolCatalogCache.isLoaded = false;
            schoolCatalogCache.isLoading = false;
            schoolCatalogCache.failCount = 0;
            schoolCatalogCache.disabled = false;
            schoolCatalogCache.promise = null;
            schoolCatalogCache.teacherMap.clear();
            mentorResolved.clear();
        }
        if (profileId) schoolCatalogCache.profileId = profileId;

        if (schoolCatalogCache.disabled || schoolCatalogCache.isLoaded) return schoolCatalogCache;
        if (schoolCatalogCache.isLoading && schoolCatalogCache.promise) return schoolCatalogCache.promise;

        schoolCatalogCache.isLoading = true;
        schoolCatalogCache.promise = (async () => {
            try {
                if (!token) return schoolCatalogCache;

                if (!schoolCatalogCache.schoolId) {
                    const info = (typeof getMeshSessionInfo === 'function') ? await getMeshSessionInfo({ token, profileId }) : null;
                    if (info) {
                        schoolCatalogCache.schoolId = info.schoolId || info.organizationId || null;
                        if (!schoolCatalogCache.profileId && info.profileId) schoolCatalogCache.profileId = info.profileId;
                        const fio = `${info.lastName || ''} ${info.firstName || ''} ${info.middleName || ''}`.trim();
                        if (fio) schoolCatalogCache.myFio = fio;
                    } else {
                        schoolCatalogCache.failCount++;
                    }
                }

                if (schoolCatalogCache.failCount >= 2) {
                    schoolCatalogCache.disabled = true;
                    schoolCatalogCache.isLoaded = true;
                    return schoolCatalogCache;
                }

                const sq = schoolCatalogCache.schoolId ? `&school_id=${schoolCatalogCache.schoolId}` : '';
                const authHeaders = h || await getHeaders();
                const reqHeaders = { ...authHeaders, "x-mes-subsystem": "teacherweb", "accept": "application/json" };

                const rawTeachers = [];
                for (let page = 1; page <= 10; page++) {
                    try {
                        const r = await fetch(`${getApiBase()}/api/ej/core/teacher/v1/teacher_profiles?per_page=100&page=${page}${sq}`, { headers: reqHeaders });
                        if (!r.ok) { if (page === 1) schoolCatalogCache.failCount++; break; }
                        const res = await r.json();
                        const list = Array.isArray(res) ? res : (res?.teacher_profiles || res?.data || []);
                        rawTeachers.push(...list);
                        if (list.length < 100) break;
                    } catch { if (page === 1) schoolCatalogCache.failCount++; break; }
                }

                rawTeachers.forEach(t => {
                    const u = t.user || t.person || t;
                    const fio = `${u.last_name || ''} ${u.first_name || ''} ${u.middle_name || ''}`.trim() || u.full_name || u.name;
                    if (fio) {
                        schoolCatalogCache.teacherMap.set(String(t.id), fio);
                        schoolCatalogCache.teacherMap.set(Number(t.id), fio);
                    }
                });

                schoolCatalogCache.isLoaded = true;
            } catch (err) {
                schoolCatalogCache.failCount++;
            } finally {
                schoolCatalogCache.isLoading = false;
                if (schoolCatalogCache.failCount >= 2) {
                    schoolCatalogCache.disabled = true;
                    schoolCatalogCache.isLoaded = true;
                }
            }
            return schoolCatalogCache;
        })();

        return schoolCatalogCache.promise;
    }

    async function getMentor(container, groupId, autoFit) {
        let el = document.getElementById('mshhlpr-mentor-content');
        if (!document.getElementById('mshhlpr-mentor-widget')) {
            container.insertAdjacentHTML('beforeend', `<div id="mshhlpr-mentor-widget"><div class="msh-widget-title">Классный руководитель</div><div id="mshhlpr-mentor-content"><span style="color:#666;font-style:italic">Загрузка...</span></div></div>`);
            el = document.getElementById('mshhlpr-mentor-content');
        } else if (el && lastGroupId !== groupId) {
            el.innerHTML = '<span style="color:#666;font-style:italic">Загрузка...</span>';
        }

        if (!groupId || !el) return;

        // Защита от спама: если группа уже в процессе загрузки прямо сейчас — не дублируем вызовы
        if (mentorLoading.has(groupId)) return;

        // Если для этой группы классрук уже был определен (или отработал fallback)
        if (mentorResolved.has(groupId)) {
            const cachedName = mentorResolved.get(groupId);
            const nameEl = el.querySelector('#mshhlpr-mentor-name');
            if (!nameEl || nameEl.textContent !== cachedName) {
                const cName = classCache.className || "?";
                el.innerHTML = `<div style="font-size:10px;color:#2e7d32;font-weight:700;margin-bottom:4px">Класс ${cName}</div><span id="mshhlpr-mentor-name" style="font-size:13px;font-weight:700;color:#333" title="${cachedName}">${cachedName}</span>`;
                if (document.getElementById('mshhlpr-journal-sidebar')?.classList.contains('mshhlpr-sidebar-expanded')) {
                    requestAnimationFrame(() => autoFit(document.getElementById('mshhlpr-mentor-name')));
                }
            }
            return;
        }

        mentorLoading.add(groupId);
        let className = "?", unitId = null, mentorName = null;

        try {
            await ensureClassLoaded(groupId);
            const curEl = document.getElementById('mshhlpr-mentor-content');
            if (getGroupId() !== groupId || !curEl) return;

            if (!classCache.isLoaded) return;

            unitId = classCache.classUnitId;
            className = classCache.className || "?";
            mentorName = (classCache.mentorName && !/не назначен|^—$/i.test(classCache.mentorName))
                ? classCache.mentorName
                : "Не назначен";

            console.log('[МЭШ][journalTools][getMentor][API] Классный руководитель получен напрямую из student_profiles (with_mentors=true):', mentorName);

            if (mentorName !== "Не назначен") {
                classCache.mentorName = mentorName;
            }
            if (unitId) classCache.classUnitId = unitId;
            if (className && className !== "?") classCache.className = className;

            mentorResolved.set(groupId, mentorName);
            lastGroupId = groupId;

            curEl.innerHTML = `<div style="font-size:10px;color:#2e7d32;font-weight:700;margin-bottom:4px">Класс ${className}</div><span id="mshhlpr-mentor-name" style="font-size:13px;font-weight:700;color:#333" title="${mentorName}">${mentorName}</span>`;
            if (document.getElementById('mshhlpr-journal-sidebar')?.classList.contains('mshhlpr-sidebar-expanded')) {
                requestAnimationFrame(() => autoFit(document.getElementById('mshhlpr-mentor-name')));
            }
        } catch (e) {
            console.log('[МЭШ][journalTools][getMentor][API] Сбой при получении данных классрука:', e?.message || e);
            const curEl = document.getElementById('mshhlpr-mentor-content');
            if (getGroupId() !== groupId || !curEl) return;
            mentorName = "Не назначен";
            if (classCache.isLoaded) mentorResolved.set(groupId, mentorName);
            lastGroupId = groupId;

            curEl.innerHTML = `<div style="font-size:10px;color:#2e7d32;font-weight:700;margin-bottom:4px">Класс ${className}</div><span id="mshhlpr-mentor-name" style="font-size:13px;font-weight:700;color:#333" title="${mentorName}">${mentorName}</span>`;
        } finally {
            mentorLoading.delete(groupId);
        }
    }

    // --- 3. СПИСКИ И РУЛЕТКА ---
    function classLists(container) {
        if (!document.getElementById('mshhlpr-tools-widget')) {
            container.insertAdjacentHTML('beforeend', `<div id="mshhlpr-tools-widget" style="display:flex;gap:8px;width:100%;box-sizing:border-box"><button id="mshhlpr-btn-lists" class="mshhlpr-universal-toggle-btn" style="flex:1;cursor:pointer;justify-content:center;padding:8px 10px!important"><span class="mshhlpr-universal-toggle-text" style="font-size:12px!important">👥 Списки</span></button><button id="mshhlpr-btn-wheel" class="mshhlpr-universal-toggle-btn" style="flex:1;cursor:pointer;justify-content:center;padding:8px 10px!important"><span class="mshhlpr-universal-toggle-text" style="font-size:12px!important">🎡 Рулетка</span></button></div>`);
            document.getElementById('mshhlpr-btn-lists').onclick = openListsModal;
            document.getElementById('mshhlpr-btn-wheel').onclick = russianRoulette;
        }

        async function openListsModal() {
            if (!classCache.isLoaded) return meshToast('Списки загружаются, подождите пару секунд...', 'info');

            const { ov } = createModal('420px', `
                <div class="mshhlpr-modal-header"><span>👥 Списки класса</span><button class="mshhlpr-modal-close">×</button></div>
                <div id="msh-lists-dynamic-body" style="display:flex;flex-direction:column;align-items:center;justify-content:center;padding:40px 20px;min-height:260px;">
                    <div class="mshhlpr-loader-icon">⏳</div>
                    <div style="font-weight:600;color:#2e7d32;font-size:14px;margin-top:10px;">Сверка отсутствующих с журналом...</div>
                </div>
            `);

            await fetchTodayAttendances(classCache.groupId);
            if (!document.body.contains(ov)) return;

            const all = classCache.profiles.map(p => p.name), absIds = classCache.absentIds || [];
            const pres = classCache.profiles.filter(p => !absIds.includes(String(p.id))).map(p => p.name);
            const abs = classCache.profiles.filter(p => absIds.includes(String(p.id))).map(p => p.name), hasAbs = abs.length > 0;

            const contentBox = ov.querySelector('.mshhlpr-modal-content');
            if (contentBox) contentBox.style.width = hasAbs ? '920px' : '360px';

            const cCol = (t, l, c, id) => `<div style="flex:1;display:flex;flex-direction:column;gap:8px"><div style="color:${c};font-weight:700;font-size:13px">${t}</div><textarea readonly style="width:100%;height:260px;font-family:monospace;font-size:12px;border:1px solid #ccc;border-radius:8px;padding:8px;resize:none;background:#fafafa;box-sizing:border-box">${l.join('\n')}</textarea><button id="${id}" style="width:100%;background:#eaeaea;color:#333;border:1px solid #ccc;border-radius:6px;padding:6px;font-weight:700;cursor:pointer;font-size:12px;transition:.2s">📋 Скопировать</button></div>`;
            
            const dynamicBody = ov.querySelector('#msh-lists-dynamic-body');
            if (dynamicBody) {
                dynamicBody.style.cssText = 'display:flex;gap:15px;padding:20px;min-height:auto;';
                dynamicBody.innerHTML = `${cCol(`Все ученики (${all.length})`,all,'#2196f3','msh-c-all')}${hasAbs ? cCol(`Присутствуют (${pres.length})`,pres,'#4caf50','msh-c-pres') + cCol(`Отсутствуют (${abs.length})`,abs,'#f44336','msh-c-abs') : ''}`;
            }

            const bind = (s, txt) => { 
                const b = ov.querySelector(s); 
                if (b) b.onclick = () => { 
                    navigator.clipboard.writeText(txt); 
                    b.textContent = '✅ Скопировано!'; b.style.background = '#4caf50'; b.style.color = '#fff'; 
                    setTimeout(() => { b.textContent = '📋 Скопировать'; b.style.background = '#eaeaea'; b.style.color = '#333'; }, 1200); 
                }; 
            };
            bind('#msh-c-all', all.join('\n')); 
            if (hasAbs) { bind('#msh-c-pres', pres.join('\n')); bind('#msh-c-abs', abs.join('\n')); }
        }

        async function russianRoulette() {
            if (!classCache.isLoaded) return meshToast('Списки загружаются...', 'info');
            const KEY = `mesh_roulette_${classCache.groupId}`;
            if (rouletteState.groupId !== classCache.groupId) {
                rouletteState.groupId = classCache.groupId;
                rouletteState.participants = [];
                rouletteState.excluded = [];
                rouletteState.manualExcluded = new Set();
            }

            const getRecentIds = () => {
                try {
                    const past = JSON.parse(sessionStorage.getItem(KEY) || '[]');
                    return new Set(past.filter(w => Date.now() - w.time < 2400000).map(w => String(w.id)));
                } catch { return new Set(); }
            };
            const removeRecentId = (id) => {
                try {
                    const past = JSON.parse(sessionStorage.getItem(KEY) || '[]');
                    sessionStorage.setItem(KEY, JSON.stringify(past.filter(w => String(w.id) !== String(id))));
                } catch {}
            };
            const getCustoms = () => ({
                inList: rouletteState.participants.filter(p => String(p.id).startsWith('c_')),
                outList: rouletteState.excluded.filter(p => String(p.id).startsWith('c_'))
            });
            const escHtml = (s) => String(s || '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

            rouletteState.currentRotation = 0;
            rouletteState.isSpinning = false;

            const minMarks = valCache.classMinMarks?.[classCache.groupId] ?? valCfg?.minMarks ?? (detectWeeklyLessons() === 1 ? 3 : 5);
            const classBadge = classCache.className ? `<span class="mshhlpr-ag-header-badge">Класс ${classCache.className}</span>` : '';

            const { ov, close: rawClose } = createModal('min(1140px, 94vw)', `
                <div class="mshhlpr-modal-header">
                    <div class="mshhlpr-rl-header-left">
                        <span>🎡 Рулетка</span>
                        ${classBadge}
                    </div>
                    <button class="mshhlpr-modal-close" title="Закрыть">&times;</button>
                </div>
                <div class="mshhlpr-rl-layout">
                    <div class="mshhlpr-rl-stage">
                        <canvas id="mesh-confetti-canvas"></canvas>
                        <div class="mshhlpr-rl-wheel-area">
                            <div class="mshhlpr-rl-wheel-wrap">
                                <canvas id="mesh-wheel-canvas" width="1000" height="1000"></canvas>
                                <svg class="mshhlpr-rl-pointer" viewBox="0 0 48 34" aria-hidden="true">
                                    <path d="M2 17 L34 4 Q45 4 45 17 Q45 30 34 30 Z" fill="#dc2626" stroke="#ffffff" stroke-width="2.5" stroke-linejoin="round"/>
                                    <circle cx="35" cy="17" r="4" fill="#ffffff"/>
                                </svg>
                            </div>
                        </div>
                        <div class="mshhlpr-rl-footer-bar">
                            <div id="mesh-roulette-winner">⏳ Сверка отсутствующих...</div>
                            <button id="mesh-roulette-spin" class="mshhlpr-rl-spin-btn" disabled>Крутить!</button>
                        </div>
                    </div>
                    <div class="mshhlpr-rl-panel">
                        <div class="mshhlpr-rl-presets">
                            <button type="button" class="mshhlpr-rl-preset" data-preset="all">Весь класс</button>
                            <button type="button" class="mshhlpr-rl-preset" data-preset="present">Без отсутствующих</button>
                            <button type="button" class="mshhlpr-rl-preset" data-preset="few_marks" title="Меньше ${minMarks} оценок">Мало оценок</button>
                            <button type="button" class="mshhlpr-rl-preset" data-preset="lowest_5">5 с низким баллом</button>
                        </div>
                        <div class="mshhlpr-rl-add-row">
                            <input type="text" id="mesh-r-custom" class="mshhlpr-input" placeholder="Добавить имя...">
                            <button type="button" id="mesh-r-add" class="mshhlpr-rl-add-btn" title="Добавить">＋</button>
                        </div>
                        <div class="mshhlpr-rl-list-head is-in"><span>В колесе</span><span id="c-in">0</span></div>
                        <ul id="mesh-r-in" class="mshhlpr-rl-list"></ul>
                        <div class="mshhlpr-rl-list-head"><span>Выбывшие</span><span id="c-out">0</span></div>
                        <ul id="mesh-r-out" class="mshhlpr-rl-list"></ul>
                    </div>
                </div>
            `, 'hidden');

            ov.classList.add('mshhlpr-rl-overlay');
            const modalBox = ov.querySelector('.mshhlpr-modal-content');
            if (modalBox) modalBox.classList.add('mshhlpr-rl-modal');

            const canvas = ov.querySelector('#mesh-wheel-canvas');
            const confettiCanvas = ov.querySelector('#mesh-confetti-canvas');
            const pointerEl = ov.querySelector('.mshhlpr-rl-pointer');
            const spinBtn = ov.querySelector('#mesh-roulette-spin');
            const winnerTxt = ov.querySelector('#mesh-roulette-winner');
            const customInput = ov.querySelector('#mesh-r-custom');
            const presetBtns = Array.from(ov.querySelectorAll('.mshhlpr-rl-preset'));
            const stageEl = ov.querySelector('.mshhlpr-rl-stage');

            const PALETTE = ['#ef4444', '#f59e0b', '#10b981', '#3b82f6', '#8b5cf6', '#06b6d4', '#ec4899', '#84cc16', '#f97316', '#6366f1'];
            let absSet = new Set((classCache.absentIds || []).map(String));
            let angle = 0, vel = 0, spinDecay = 0.45, pointerAngle = 0, pointerVel = 0, lastPinIdx = null, pending = false;
            let rafId = 0, lastFrame = 0, audioCtx = null, audioUnlocked = false, confettiParticles = [], confettiRaf = 0;
            let activePointerId = null, dragging = false, dragMoved = 0, lastDragAngle = 0, dragSamples = [];

            const onKeyDown = (e) => {
                if (!document.body.contains(ov)) { cleanup(); return; }
                if (e.key === 'Escape') { e.preventDefault(); close(); }
                else if (e.code === 'Space' && !['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName)) {
                    e.preventDefault();
                    startSpin();
                }
            };
            const cleanup = () => {
                document.removeEventListener('keydown', onKeyDown);
                if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
                if (confettiRaf) { cancelAnimationFrame(confettiRaf); confettiRaf = 0; }
                if (audioCtx) { audioCtx.close().catch(() => {}); audioCtx = null; audioUnlocked = false; }
            };
            document.addEventListener('keydown', onKeyDown);
            const close = () => { cleanup(); rawClose(); };
            ov.onclick = e => { if (e.target === ov) close(); };
            const closeBtn = ov.querySelector('.mshhlpr-modal-close');
            if (closeBtn) closeBtn.onclick = close;

            const ensureAudio = () => {
                try {
                    const AC = window.AudioContext || window.webkitAudioContext;
                    if (!AC) return null;
                    if (!audioCtx) audioCtx = new AC();
                    if (audioCtx.state !== 'running') audioCtx.resume().catch(() => {});
                    if (!audioUnlocked) {
                        const buf = audioCtx.createBuffer(1, 1, 22050);
                        const src = audioCtx.createBufferSource();
                        src.buffer = buf;
                        src.connect(audioCtx.destination);
                        src.start(0);
                        audioUnlocked = true;
                    }
                    return audioCtx;
                } catch { return null; }
            };

            const playTick = (speed = 10) => {
                const ctx = audioCtx;
                if (!ctx || ctx.state !== 'running') return;
                const now = ctx.currentTime;
                const osc = ctx.createOscillator();
                const gain = ctx.createGain();
                osc.type = 'triangle';
                osc.frequency.setValueAtTime(Math.min(1050, 700 + speed * 14), now);
                osc.frequency.exponentialRampToValueAtTime(320, now + 0.025);
                gain.gain.setValueAtTime(0.14, now);
                gain.gain.exponentialRampToValueAtTime(0.001, now + 0.025);
                osc.connect(gain);
                gain.connect(ctx.destination);
                osc.start(now);
                osc.stop(now + 0.028);
            };

            const getSector = () => {
                const n = rouletteState.participants.length;
                if (!n) return -1;
                const tau = Math.PI * 2;
                const norm = (((-angle) % tau) + tau) % tau;
                return Math.floor(norm / (tau / n)) % n;
            };

            const getPinIdx = () => {
                const n = rouletteState.participants.length;
                return n ? Math.floor((-angle) / ((Math.PI * 2) / n)) : null;
            };

            const setActivePreset = (mode) => {
                presetBtns.forEach(b => b.classList.toggle('is-active', !!mode && b.dataset.preset === mode));
            };

            const applyTransform = () => {
                canvas.style.transform = `rotate(${angle}rad)`;
                rouletteState.currentRotation = (angle * 180) / Math.PI;
                pointerEl.style.transform = `translateY(-50%) rotate(${pointerAngle}deg)`;
            };

            const checkSectorTick = (speed) => {
                const pin = getPinIdx();
                if (pin !== null && lastPinIdx !== null && pin !== lastPinIdx) {
                    playTick(Math.abs(speed));
                    const kick = Math.min(28, Math.max(14, Math.abs(speed) * 1.4));
                    pointerAngle = speed >= 0 ? -kick : kick;
                    pointerVel = 0;
                }
                lastPinIdx = pin;
            };

            const launchConfetti = () => {
                const w = confettiCanvas.width = stageEl.clientWidth || 600;
                const h = confettiCanvas.height = stageEl.clientHeight || 500;
                const ctx = confettiCanvas.getContext('2d');
                confettiParticles = Array.from({ length: 70 }, () => ({
                    x: w * 0.5 + (Math.random() - 0.5) * 80,
                    y: h * 0.5 + (Math.random() - 0.5) * 40,
                    vx: (Math.random() - 0.5) * 11,
                    vy: -Math.random() * 11 - 4,
                    size: 6 + Math.random() * 6,
                    color: PALETTE[Math.floor(Math.random() * PALETTE.length)],
                    rot: Math.random() * Math.PI * 2,
                    vrot: (Math.random() - 0.5) * 0.3,
                    life: 1
                }));
                if (confettiRaf) cancelAnimationFrame(confettiRaf);
                const start = performance.now();
                const step = (now) => {
                    if (!document.body.contains(ov)) { confettiRaf = 0; return; }
                    const elapsed = now - start;
                    ctx.clearRect(0, 0, w, h);
                    let alive = 0;
                    for (const p of confettiParticles) {
                        p.vy += 0.28;
                        p.x += p.vx;
                        p.y += p.vy;
                        p.rot += p.vrot;
                        p.life = Math.max(0, 1 - elapsed / 2600);
                        if (p.life > 0 && p.y < h + 30) {
                            alive++;
                            ctx.save();
                            ctx.globalAlpha = p.life;
                            ctx.translate(p.x, p.y);
                            ctx.rotate(p.rot);
                            ctx.fillStyle = p.color;
                            ctx.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2);
                            ctx.restore();
                        }
                    }
                    if (alive && elapsed < 2600) confettiRaf = requestAnimationFrame(step);
                    else { ctx.clearRect(0, 0, w, h); confettiRaf = 0; }
                };
                confettiRaf = requestAnimationFrame(step);
            };

            const drawWheel = (list) => {
                const ctx = canvas.getContext('2d');
                const size = canvas.width, cx = size / 2, r = 478, n = list.length;
                ctx.clearRect(0, 0, size, size);
                ctx.textBaseline = 'middle';

                if (!n) {
                    ctx.beginPath();
                    ctx.arc(cx, cx, r, 0, Math.PI * 2);
                    ctx.fillStyle = '#f1f5f9';
                    ctx.fill();
                    ctx.strokeStyle = '#cbd5e1';
                    ctx.lineWidth = 4;
                    ctx.stroke();
                    ctx.textAlign = 'center';
                    ctx.fillStyle = '#64748b';
                    ctx.font = '700 40px "Segoe UI", Roboto, sans-serif';
                    ctx.fillText('Нет учеников', cx, cx);
                    return;
                }

                const arc = (Math.PI * 2) / n;
                for (let i = 0; i < n; i++) {
                    const a = i * arc;
                    ctx.beginPath();
                    ctx.moveTo(cx, cx);
                    ctx.arc(cx, cx, r, a, a + arc);
                    ctx.closePath();
                    let color = PALETTE[i % PALETTE.length];
                    if (n > 1 && n % PALETTE.length !== 0 && i === n - 1 && color === PALETTE[0]) color = PALETTE[2];
                    ctx.fillStyle = color;
                    ctx.fill();
                    ctx.strokeStyle = 'rgba(255,255,255,0.85)';
                    ctx.lineWidth = 3;
                    ctx.stroke();

                    ctx.save();
                    ctx.translate(cx, cx);
                    ctx.rotate(a + arc / 2);
                    ctx.textAlign = 'right';
                    ctx.fillStyle = '#ffffff';
                    ctx.font = `700 ${n > 28 ? 20 : n > 18 ? 25 : n > 10 ? 31 : 38}px "Segoe UI", Roboto, sans-serif`;
                    ctx.shadowColor = 'rgba(15, 23, 42, 0.45)';
                    ctx.shadowBlur = 6;
                    ctx.fillText(list[i].shortName, r - 38, 0, r * 0.62);
                    ctx.restore();
                }

                // Внешний обод и пины на границах секторов
                ctx.beginPath();
                ctx.arc(cx, cx, r, 0, Math.PI * 2);
                ctx.strokeStyle = '#ffffff';
                ctx.lineWidth = 8;
                ctx.stroke();

                for (let i = 0; i < n; i++) {
                    const a = i * arc;
                    const px = cx + Math.cos(a) * r;
                    const py = cx + Math.sin(a) * r;
                    ctx.beginPath();
                    ctx.arc(px, py, n > 30 ? 4 : 6, 0, Math.PI * 2);
                    ctx.fillStyle = '#f8fafc';
                    ctx.fill();
                    ctx.strokeStyle = '#64748b';
                    ctx.lineWidth = 2;
                    ctx.stroke();
                }

                // Центральный хаб
                ctx.beginPath();
                ctx.arc(cx, cx, 52, 0, Math.PI * 2);
                ctx.fillStyle = '#ffffff';
                ctx.fill();
                ctx.strokeStyle = '#2e7d32';
                ctx.lineWidth = 6;
                ctx.stroke();
                ctx.fillStyle = '#2e7d32';
                ctx.font = '700 30px "Segoe UI", Roboto, sans-serif';
                ctx.textAlign = 'center';
                ctx.fillText('▶', cx + 3, cx + 1);
            };

            const syncSpinBtn = () => {
                const ok = rouletteState.participants.length > 0 && !rouletteState.isSpinning;
                spinBtn.disabled = !ok;
                spinBtn.textContent = pending && ok ? 'Крутить дальше' : 'Крутить!';
            };

            const upLists = () => {
                const cin = ov.querySelector('#c-in'), cout = ov.querySelector('#c-out');
                if (cin) cin.textContent = rouletteState.participants.length;
                if (cout) cout.textContent = rouletteState.excluded.length;

                const renderItem = (p, i, out) => {
                    const isAbs = out && absSet.has(String(p.id));
                    return `<li class="mshhlpr-rl-item${out ? ' is-out' : ''}">
                        <span class="mshhlpr-rl-item-name" title="${escHtml(p.name)}">${escHtml(p.shortName)}</span>
                        ${isAbs ? '<span class="mshhlpr-rl-abs-tag" title="Отсутствует сегодня">Н</span>' : ''}
                        <button type="button" data-idx="${i}" class="mshhlpr-rl-item-btn msh-rb ${out ? 'o' : 'i'}" title="${out ? 'Вернуть в колесо' : 'Убрать'}">${out ? '↩' : '✕'}</button>
                    </li>`;
                };
                const rin = ov.querySelector('#mesh-r-in'), rout = ov.querySelector('#mesh-r-out');
                if (rin) rin.innerHTML = rouletteState.participants.map((p, i) => renderItem(p, i, false)).join('');
                if (rout) rout.innerHTML = rouletteState.excluded.map((p, i) => renderItem(p, i, true)).join('');

                ov.querySelectorAll('.msh-rb').forEach(b => b.onclick = () => {
                    if (rouletteState.isSpinning) return;
                    const out = b.classList.contains('o');
                    const idx = Number(b.dataset.idx);
                    if (out) {
                        const item = rouletteState.excluded.splice(idx, 1)[0];
                        rouletteState.participants.push(item);
                        rouletteState.manualExcluded.delete(String(item.id));
                        removeRecentId(String(item.id));
                    } else {
                        const item = rouletteState.participants.splice(idx, 1)[0];
                        rouletteState.excluded.push(item);
                        rouletteState.manualExcluded.add(String(item.id));
                    }
                    setActivePreset(null);
                    pending = false;
                    upAll();
                });
                syncSpinBtn();
            };

            const resetWheel = () => {
                angle = 0; vel = 0; pointerAngle = 0; pointerVel = 0; pending = false;
                lastPinIdx = getPinIdx();
                applyTransform();
            };

            const upAll = () => {
                upLists();
                drawWheel(rouletteState.participants);
                lastPinIdx = getPinIdx();
                applyTransform();
            };

            const finishSpin = () => {
                rouletteState.isSpinning = false;
                vel = 0;
                canvas.classList.remove('is-spinning');
                const idx = getSector();
                const win = rouletteState.participants[idx];
                if (!win) { syncSpinBtn(); return; }
                winnerTxt.textContent = `🎉 ${win.name} 🎉`;
                winnerTxt.classList.add('is-win');
                if (!String(win.id).startsWith('c_')) {
                    const p = JSON.parse(sessionStorage.getItem(KEY) || '[]');
                    p.push({ id: String(win.id), time: Date.now() });
                    sessionStorage.setItem(KEY, JSON.stringify(p));
                }
                rouletteState.excluded.push(rouletteState.participants.splice(idx, 1)[0]);
                pending = true;
                upLists();
                launchConfetti();
            };

            const ensureLoop = () => {
                if (rafId) return;
                lastFrame = performance.now();
                const tick = (now) => {
                    if (!document.body.contains(ov)) { cleanup(); return; }
                    const dt = Math.min(0.05, Math.max(0.001, (now - lastFrame) / 1000));
                    lastFrame = now;

                    if (rouletteState.isSpinning) {
                        angle += vel * dt;
                        vel *= Math.pow(spinDecay, dt);
                        if (Math.abs(vel) < 2.5) {
                            const next = Math.abs(vel) - 0.38 * dt;
                            vel = next <= 0 ? 0 : Math.sign(vel) * next;
                        }
                        checkSectorTick(vel);
                        if (Math.abs(vel) < 0.04) finishSpin();
                    }

                    // Пружина живой стрелки
                    pointerVel += (-260 * pointerAngle - 22 * pointerVel) * dt;
                    pointerAngle += pointerVel * dt;
                    applyTransform();

                    if (rouletteState.isSpinning || Math.abs(pointerAngle) > 0.08 || Math.abs(pointerVel) > 0.5) {
                        rafId = requestAnimationFrame(tick);
                    } else {
                        pointerAngle = 0; pointerVel = 0;
                        applyTransform();
                        rafId = 0;
                    }
                };
                rafId = requestAnimationFrame(tick);
            };

            const startSpin = (initialVel) => {
                if (rouletteState.isSpinning || !rouletteState.participants.length) return;
                ensureAudio();
                if (pending) {
                    drawWheel(rouletteState.participants);
                    pending = false;
                    lastPinIdx = getPinIdx();
                }
                rouletteState.isSpinning = true;
                canvas.classList.add('is-spinning');
                winnerTxt.classList.remove('is-win');
                winnerTxt.textContent = 'Вращение...';
                if (typeof initialVel === 'number') {
                    vel = initialVel;
                    spinDecay = 0.45;
                } else {
                    vel = 11 + Math.random() * 21;
                    spinDecay = 0.40 + Math.random() * 0.14;
                }
                lastPinIdx = getPinIdx();
                syncSpinBtn();
                ensureLoop();
            };

            const getJournalStats = () => {
                const map = new Map();
                document.querySelectorAll('.f0eMcueVzidF1N9SAffu').forEach(r => {
                    const mc = r.querySelector('div[data-test-id^="markCell-"], div[data-test-component^="markCell-"]');
                    const stId = mc ? getTestId(mc).match(/markCell-(\d+)_/)?.[1] : null;
                    let prof = stId ? classCache.profiles.find(p => String(p.id) === stId) : null;
                    if (!prof) {
                        const nm = (r.querySelector('td span[title]')?.childNodes[0]?.nodeValue || r.querySelector('td span[title]')?.textContent || '').trim();
                        if (nm) prof = classCache.profiles.find(p => p.name === nm || p.shortName === nm || nm.startsWith(p.shortName));
                    }
                    if (!prof) return;
                    const d = analyzeStudentRow(r, false);
                    map.set(String(prof.id), { marksCount: d.marksCount, avg: d.avg });
                });
                return map;
            };

            const applyPreset = (mode, isInit = false) => {
                if (rouletteState.isSpinning) return;
                const present = classCache.profiles.filter(p => !absSet.has(String(p.id)));
                const { inList: customIn, outList: customOut } = getCustoms();
                let nextIn = null, nextOut = null;

                if (mode === 'all') {
                    rouletteState.manualExcluded.clear();
                    nextIn = [...classCache.profiles, ...customIn, ...customOut];
                    nextOut = [];
                } else if (mode === 'present') {
                    if (!isInit) rouletteState.manualExcluded.clear();
                    const blocked = new Set([...absSet, ...getRecentIds(), ...rouletteState.manualExcluded]);
                    nextIn = [...classCache.profiles.filter(p => !blocked.has(String(p.id))), ...customIn];
                    nextOut = [...classCache.profiles.filter(p => blocked.has(String(p.id))), ...customOut];
                } else if (mode === 'few_marks') {
                    const stats = getJournalStats();
                    if (!stats.size) return meshToast('Откройте таблицу журнала с оценками', 'info');
                    nextIn = present.filter(p => (stats.get(String(p.id))?.marksCount ?? 0) < minMarks);
                    if (!nextIn.length) return meshToast(`Нет учеников с оценками меньше ${minMarks}`, 'info');
                    const inSet = new Set(nextIn.map(p => String(p.id)));
                    nextOut = classCache.profiles.filter(p => !inSet.has(String(p.id)));
                } else if (mode === 'lowest_5') {
                    const stats = getJournalStats();
                    if (!stats.size) return meshToast('Откройте таблицу журнала с оценками', 'info');
                    nextIn = present
                        .map(p => ({ p, s: stats.get(String(p.id)) }))
                        .filter(x => x.s && !isNaN(x.s.avg))
                        .sort((a, b) => a.s.avg - b.s.avg || a.s.marksCount - b.s.marksCount)
                        .slice(0, 5)
                        .map(x => x.p);
                    if (!nextIn.length) return meshToast('Недостаточно данных об оценках', 'info');
                    const inSet = new Set(nextIn.map(p => String(p.id)));
                    nextOut = classCache.profiles.filter(p => !inSet.has(String(p.id)));
                }

                if (!nextIn) return;
                rouletteState.participants = nextIn;
                rouletteState.excluded = nextOut;
                setActivePreset(mode);
                winnerTxt.classList.remove('is-win');
                winnerTxt.textContent = 'Крутите барабан!';
                resetWheel();
                upAll();
            };

            presetBtns.forEach(b => b.onclick = () => applyPreset(b.dataset.preset));

            const addCustom = () => {
                const v = customInput.value.trim();
                if (!v || rouletteState.isSpinning) return;
                rouletteState.participants.push({ id: 'c_' + Date.now(), name: v, shortName: v });
                customInput.value = '';
                setActivePreset(null);
                pending = false;
                upAll();
            };
            ov.querySelector('#mesh-r-add').onclick = addCustom;
            customInput.onkeydown = e => { if (e.key === 'Enter') addCustom(); };
            spinBtn.onclick = () => startSpin();

            // Клик и бросок мышкой по самому колесу
            const getPointerAngle = (e) => {
                const rect = canvas.getBoundingClientRect();
                return Math.atan2(e.clientY - (rect.top + rect.height / 2), e.clientX - (rect.left + rect.width / 2));
            };
            canvas.addEventListener('pointerdown', (e) => {
                if (activePointerId !== null || (e.pointerType === 'mouse' && e.button !== 0) || rouletteState.isSpinning || !rouletteState.participants.length) return;
                ensureAudio();
                if (pending) {
                    drawWheel(rouletteState.participants);
                    pending = false;
                    lastPinIdx = getPinIdx();
                }
                activePointerId = e.pointerId;
                dragging = true;
                dragMoved = 0;
                dragSamples = [];
                lastDragAngle = getPointerAngle(e);
                canvas.classList.add('is-dragging');
                try { canvas.setPointerCapture(e.pointerId); } catch {}
            });
            canvas.addEventListener('pointermove', (e) => {
                if (!dragging || e.pointerId !== activePointerId) return;
                const cur = getPointerAngle(e);
                const da = Math.atan2(Math.sin(cur - lastDragAngle), Math.cos(cur - lastDragAngle));
                lastDragAngle = cur;
                angle += da;
                dragMoved += Math.abs(da);
                const now = performance.now();
                dragSamples.push({ t: now, da });
                while (dragSamples.length && now - dragSamples[0].t > 100) dragSamples.shift();
                checkSectorTick(da * 45);
                ensureLoop();
            });
            const endDrag = (e) => {
                if (!dragging || e.pointerId !== activePointerId) return;
                activePointerId = null;
                dragging = false;
                canvas.classList.remove('is-dragging');
                if (dragMoved < 0.08) return startSpin();
                let sumDa = 0, span = 0;
                if (dragSamples.length >= 2) {
                    sumDa = dragSamples.reduce((acc, s) => acc + s.da, 0);
                    span = (dragSamples[dragSamples.length - 1].t - dragSamples[0].t) / 1000;
                }
                const releaseVel = span > 0.005 ? Math.max(-36, Math.min(36, sumDa / span)) : 0;
                if (Math.abs(releaseVel) >= 1.8) {
                    startSpin(Math.sign(releaseVel) * Math.max(Math.abs(releaseVel) * 1.15, 7));
                }
            };
            canvas.addEventListener('pointerup', endDrag);
            canvas.addEventListener('pointercancel', endDrag);

            await fetchTodayAttendances(classCache.groupId);
            if (!document.body.contains(ov)) return;

            absSet = new Set((classCache.absentIds || []).map(String));
            applyPreset('present', true);
        }
    }

    // --- 4. ОПРЕДЕЛЕНИЕ КОЛИЧЕСТВА УРОКОВ В НЕДЕЛЮ ---
    function detectWeeklyLessons() {
        const dates = [];
        document.querySelectorAll('th:has(div[data-test-id*="scheduleLessonCell"]), th:has(div[data-test-component*="scheduleLessonCell"])').forEach(th => {
            const d = parseInt(th.querySelector('.BR21L6DXj8Qc_95TamW2, .E8taxZlPjqlq_tc1djmu:last-child')?.textContent, 10);
            if (!isNaN(d)) {
                const count = parseInt(th.getAttribute('colspan'), 10) || 1;
                for (let k = 0; k < count; k++) dates.push(d);
            }
        });
        if (!dates.length) return 1;
        let months = 1;
        for (let i = 1; i < dates.length; i++) if (dates[i] < dates[i - 1]) months++;
        return Math.max(1, Math.round((dates.length / months) / 4));
    }

    let isSyncingLayers = false;

    async function syncJournalLayers() {
        if (isSyncingLayers || !valCfg?.isActive) return;

        const hasExtraCols = document.querySelector('th .LKRuApLWrUdHtvbuDW3y, th .xKVlKLXTU2TC_B8nGg40')
            || Array.from(document.querySelectorAll('th span')).some(s => /ср\.\s*балл\s*по\s*(теме|итогу)/i.test(s.textContent));
        if (!hasExtraCols) return;

        const btn = document.querySelector('button[data-test-id="JournalLayersPopupSettings"], button[data-test-component="JournalLayersPopupSettings"]');
        if (!btn) return;

        isSyncingLayers = true;
        const st = document.createElement('style');
        st.textContent = 'div[role="tooltip"][data-test-id="settingsSidePage"],div[role="tooltip"][data-test-component="settingsSidePage"]{opacity:0!important;pointer-events:none!important}';
        document.head.appendChild(st);

        try {
            btn.click();
            let pop = null;
            for (let i = 0; i < 20 && !pop; i++) {
                await sleep(50);
                pop = document.querySelector('div[role="tooltip"][data-test-id="settingsSidePage"], div[role="tooltip"][data-test-component="settingsSidePage"]');
            }
            if (!pop) return;

            for (const inp of pop.querySelectorAll('input[data-test-id="settingsSidePageToggleGridSettings"], input[data-test-component="settingsSidePageToggleGridSettings"]')) {
                if (inp.checked) { inp.click(); await sleep(40); }
            }

            (pop.querySelector('footer button[data-test-id="settingsSidePage"], footer button[data-test-component="settingsSidePage"]') || btn).click();
            await sleep(300);
            valState.sig = "";
        } finally {
            st.remove();
            isSyncingLayers = false;
        }
    }

    function analyzeStudentRow(r, isFinals) {
        if (isFinals) {
            let s = 0, c = 0, yrC = null, yrV = null, exV = null, fnC = null, fnV = null, missingPeriod = false;
            const periodMarks = [];
            r.querySelectorAll('div[data-test-id*="markCell"], div[data-test-component*="markCell"]').forEach(cl => {
                const id = getTestId(cl), v = parseInt((cl.querySelector('.R4p7ZXgwQ59R96TEeVm3') || cl.querySelector('span'))?.textContent.trim());
                if (id.includes('_yearResult')) { yrC = cl.closest('td'); if (!isNaN(v)) yrV = v; }
                else if (id.includes('_yearExam')) { if (!isNaN(v)) exV = v; }
                else if (id.includes('_yearAttestation')) { fnC = cl.closest('td'); if (!isNaN(v)) fnV = v; }
                else if (id.includes('_finalResult')) { if (!isNaN(v)) { s += v; c++; periodMarks.push(v); } else missingPeriod = true; }
            });
            const avg = c > 0 ? s / c : NaN;
            return {
                yrC, yrV, exV, fnC, fnV, periodMarks, missingPeriod, avg,
                expectedYr: c > 0 ? calcRoundMark(avg) : null,
                expectedFn: yrV !== null ? (exV !== null ? Math.round((yrV + exV) / 2) : yrV) : null
            };
        }
        const ms = getWeightedMarks(r), marksCount = ms.length, weightSum = ms.reduce((acc, m) => acc + m.weight, 0);
        const aS = Array.from(r.querySelectorAll('span')).find(s => /^\s*[2-5],\d{2}\s*$/.test(s.textContent));
        let avg = aS ? parseFloat(aS.textContent.replace(',', '.')) : NaN;
        if (isNaN(avg) && weightSum > 0) avg = Number((ms.reduce((acc, el) => acc + el.val * el.weight, 0) / weightSum).toFixed(2));
        const fc = r.querySelector('div[data-test-id*="final"], div[data-test-component*="final"]')?.closest('td') || null;
        const vStr = fc?.querySelector('.R4p7ZXgwQ59R96TEeVm3')?.textContent.trim() || '';
        const cur = vStr && !isNaN(parseInt(vStr)) ? parseInt(vStr) : null;
        return { ms, marksCount, weightSum, avg, expected: !isNaN(avg) ? calcRoundMark(avg) : null, fc, vStr, cur };
    }

    // --- 4.1. ВАЛИДАТОР ОЦЕНОК (ПРОСЧЕТ И ИНТЕРФЕЙС) ---
    async function marksValidator(container, groupId) {
        const weeklyLessons = detectWeeklyLessons(), recommendedMin = weeklyLessons === 1 ? 3 : 5;
        const isNewGroup = (valCache.grp !== groupId);
        if (isNewGroup) { valCache.grp = groupId; valState.mode = null; valState.sig = ""; cellMarksCache = {}; }

        valCache.classMinMarks = valCache.classMinMarks || {};
        if (valCache.classMinMarks[groupId] === undefined) {
            const s = await new Promise(r => chrome.storage.local.get(['activeTeacher', 'profiles', 'msh_val_cfg'], r));
            const t = (typeof getMeshActiveTeacher === 'function' ? getMeshActiveTeacher(s) : s.activeTeacher) || 'default';
            valCache.classMinMarks[groupId] = s.profiles?.[t]?.classMinMarks?.[groupId] ?? recommendedMin;
            if (!valCfg) valCfg = s.msh_val_cfg || { isActive: false };
        }

        const currentMin = valCfg.minMarks = valCache.classMinMarks[groupId];
        const rows = document.querySelectorAll('.f0eMcueVzidF1N9SAffu');
        const activeBtn = Array.from(document.querySelectorAll('button[data-test-id^="JournalControlPanelView-journal"], button[data-test-component^="JournalControlPanelView-journal"]')).find(b => b.classList.contains('C0qHlb4C7fAcYrnlODD0'));
        const cMode = activeBtn ? getTestId(activeBtn) : 'JournalControlPanelView-journal';
        const isFinals = cMode === 'JournalControlPanelView-journalResults';

        const getHint = v => v !== recommendedMin ? `С учётом количества уроков в неделю (${weeklyLessons}), минимальное количество оценок для аттестации ${recommendedMin}.` : '';
        const updateHint = v => {
            const box = document.getElementById('msh-val-hint');
            if (box) { box.textContent = getHint(v); box.style.display = box.textContent ? 'block' : 'none'; }
        };

        if (!document.getElementById('mesh-validator-ui')) {
            const valHtml = `
                <div id="mesh-validator-ui" class="mesh-unified-card" style="margin-top:10px;border-top:1px solid #ccc;padding-top:10px">
                    <div id="msh-val-head" style="cursor:pointer;display:flex;justify-content:space-between;align-items:center;font-weight:700;color:#333;font-size:13px">
                        <div>Проверка оценок</div>
                        <div id="msh-val-tog" style="width:34px;height:18px;background:${valCfg.isActive ? '#4caf50' : '#ccc'};border-radius:10px;position:relative;transition:.3s">
                            <div style="width:14px;height:14px;background:#fff;border-radius:50%;position:absolute;top:2px;left:${valCfg.isActive ? '18px' : '2px'};transition:.3s"></div>
                        </div>
                    </div>
                    <div id="msh-val-body" style="display:${valCfg.isActive ? 'block' : 'none'};margin-top:10px;font-size:12px;color:#444">
                        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">
                            <span>Мин. для аттестации:</span>
                            <input type="number" id="msh-val-min" value="${currentMin}" min="0" max="20" style="width:56px;padding:2px 6px;text-align:center;box-sizing:border-box;border:1px solid #ccc;border-radius:6px;font-weight:600;outline:none">
                        </div>
                        <div id="msh-val-hint" style="display:${getHint(currentMin) ? 'block' : 'none'};background:#fff3cd;color:#856404;border:1px solid #ffeeba;border-radius:6px;padding:6px 8px;font-size:11px;line-height:1.35;margin-top:6px;">${getHint(currentMin)}</div>
                    </div>
                </div>
            `;

            // Если виджет расписания уже случайно вставлен, вставляем ПЕРЕД ним
            const csWidget = document.getElementById('msh-cs-w');
            if (csWidget) {
                csWidget.insertAdjacentHTML('beforebegin', valHtml);
            } else {
                container.insertAdjacentHTML('beforeend', valHtml);
            }

            const minInp = document.getElementById('msh-val-min');
            const saveAndApply = async (newVal) => {
                valCache.classMinMarks[groupId] = valCfg.minMarks = newVal;
                updateHint(newVal);
                const s = await new Promise(r => chrome.storage.local.get(['profiles', 'activeTeacher'], r));
                const t = (typeof getMeshActiveTeacher === 'function' ? getMeshActiveTeacher(s) : s.activeTeacher) || 'default', p = s.profiles || {};
                if (!p[t]) p[t] = {};
                (p[t].classMinMarks = p[t].classMinMarks || {})[groupId] = newVal;
                chrome.storage.local.set({ profiles: p, msh_val_cfg: valCfg });
                valState.sig = "";
                valCfg.isActive ? marksValidator(container, groupId) : clearValidation();
            };

            document.getElementById('msh-val-head').onclick = e => { 
                if (['INPUT','BUTTON','LABEL','SPAN'].includes(e.target.tagName)) return; 
                valCfg.isActive = !valCfg.isActive; 
                document.getElementById('msh-val-tog').style.background = valCfg.isActive ? '#4caf50' : '#ccc'; 
                document.getElementById('msh-val-tog').firstElementChild.style.left = valCfg.isActive ? '18px' : '2px'; 
                document.getElementById('msh-val-body').style.display = valCfg.isActive ? 'block' : 'none'; 
                chrome.storage.local.set({ msh_val_cfg: valCfg });
                valState.sig = "";
                valCfg.isActive ? marksValidator(container, groupId) : clearValidation();
            };

            const onInputVal = e => {
                const n = parseInt(e.target.value, 10), safe = isNaN(n) ? recommendedMin : Math.max(0, n);
                if (e.type === 'change' && isNaN(n)) minInp.value = safe;
                saveAndApply(safe);
            };
            minInp.oninput = minInp.onchange = onInputVal;
        } else {
            const minInp = document.getElementById('msh-val-min');
            if (minInp && document.activeElement !== minInp && (isNewGroup || parseInt(minInp.value, 10) !== currentMin)) {
                minInp.value = currentMin;
            }
            updateHint(currentMin);
        }

        if (cMode !== valState.mode) { clearValidation(); valState.sig = ""; valState.mode = cMode; }
        if (!valCfg.isActive || cMode === 'JournalControlPanelView-journalOneLesson') return;
        syncJournalLayers();
        const hdr = await getHeaders().catch(() => null);
        if (hdr?.aid) await ensureRoundingLoaded(hdr.aid);
        const roundingLegend = getRoundingLegend();
        
        let sParts = [];
        rows.forEach(r => {
            const n = r.querySelector('td span[title]')?.textContent.trim(); if(!n) return;
            if (isFinals) {
                const gm = sel => { const d = r.querySelector(`div[data-test-id*="${sel}"], div[data-test-component*="${sel}"]`); return d ? (d.querySelector('.R4p7ZXgwQ59R96TEeVm3') || d.querySelector('span'))?.textContent.trim() || 'N' : 'N'; };
                sParts.push(`${n}:${gm('_yearResult')}:${gm('_yearExam')}:${gm('_yearAttestation')}`);
            } else {
                const fc = r.querySelector('div[data-test-id*="final"], div[data-test-component*="final"]')?.closest('td');
                const fv = fc?.querySelector('.R4p7ZXgwQ59R96TEeVm3')?.textContent.trim() || 'N';
                const hc = fc?.className.includes('mshhlpr-final-') ? 1 : 0;
                sParts.push(`${n}:${getWeightedMarks(r).map(m => `${m.val}${getSuperscript(m.weight)}`).join(',')}:${fv}:${hc}`);
            }
        });
        
        const sig = (isFinals ? "FINALS:" : "") + sParts.join('|');
        if (sig === valState.sig) return; valState.sig = sig; 
        
        rows.forEach(r => {
            const n = r.querySelector('td span[title]')?.textContent.trim(); if (!n) return;
            const d = analyzeStudentRow(r, isFinals);
            if (isFinals) {
                if (d.yrC) {
                    d.yrC.classList.remove('mshhlpr-final-correct', 'mshhlpr-final-wrong', 'mshhlpr-final-missing');
                    if (d.periodMarks.length) {
                        d.yrC.title = `Расчет годовой оценки:\n• Оценки за периоды: [${d.periodMarks.join(', ')}]\n• Средний балл периодов: ${d.avg.toFixed(2)}\n• Округление:\n${roundingLegend}\n• Ожидается: ${d.expectedYr}\n• Фактически стоит: ${d.yrV !== null ? d.yrV : 'не выставлено'}`;
                        d.yrC.classList.add(d.yrV === null ? 'mshhlpr-final-missing' : d.yrV === d.expectedYr ? 'mshhlpr-final-correct' : 'mshhlpr-final-wrong');
                    }
                }
                if (d.fnC && d.yrV !== null) {
                    d.fnC.classList.remove('mshhlpr-final-correct', 'mshhlpr-final-wrong', 'mshhlpr-final-missing');
                    let tt = `Расчет итоговой оценки:\n• Годовая оценка (Г): ${d.yrV}\n`;
                    tt += d.exV !== null
                        ? `• Оценка за экзамен (Э): ${d.exV}\n• Среднее (Г + Э) / 2: ${((d.yrV + d.exV) / 2).toFixed(2)}\n• Округление по математическим правилам => ${d.expectedFn}`
                        : `• Экзамен отсутствует => Итоговая равна Годовой\n• Ожидается: ${d.expectedFn}`;
                    d.fnC.title = tt + `\n• Фактически стоит: ${d.fnV !== null ? d.fnV : 'не выставлено'}`;
                    d.fnC.classList.add(d.fnV === null ? 'mshhlpr-final-missing' : d.fnV === d.expectedFn ? 'mshhlpr-final-correct' : 'mshhlpr-final-wrong');
                }
            } else {
                const w = r.querySelector('td span[title]')?.closest('div');
                if (w) {
                    const isError = valCfg.minMarks > 0 && d.marksCount < valCfg.minMarks;
                    w.classList.toggle('mshhlpr-bg-error', isError);
                    w.title = isError ? `Оценок: ${d.marksCount}. Нужно: ${valCfg.minMarks}` : '';
                }
                if (d.fc) {
                    d.fc.classList.remove('mshhlpr-final-correct', 'mshhlpr-final-wrong', 'mshhlpr-final-missing');
                    const msFormatted = d.ms.map(m => `${m.val}${getSuperscript(m.weight)}`);
                    d.fc.title = `Расчет триместровой оценки:\n• Физически оценок: ${d.marksCount} (Сумма весов: ${d.weightSum})\n• Список оценок:\n  ${chunkArray(msFormatted, 10)}\n• Средний балл ученика: ${d.avg.toFixed(2)}\n• Округление:\n${roundingLegend}\n• Ожидается: ${d.expected}\n• Фактически выставлено: ${d.vStr || 'не выставлено'}`;
                    d.fc.classList.add(!d.vStr ? 'mshhlpr-final-missing' : d.cur === d.expected ? 'mshhlpr-final-correct' : 'mshhlpr-final-wrong');
                }
            }
        });
        
        injectAutoFillBtn(isFinals);
    }

    function clearValidation() {
        ['mshhlpr-bg-error','mshhlpr-final-correct','mshhlpr-final-wrong','mshhlpr-final-missing','mshhlpr-rainbow-bg'].forEach(c => document.querySelectorAll(`.${c}`).forEach(e => e.classList.remove(c)));
        document.querySelectorAll('.f0eMcueVzidF1N9SAffu').forEach(r => { 
            const w=r.querySelector('td span[title]')?.closest('div'); if(w && /Оценок:|V1/.test(w.title)) w.title=""; 
            r.querySelectorAll('td').forEach(td => { if (td.title?.includes('Ожидается:')) td.title = ""; });
        });
    }
    
    // --- 4.2 АВТОВЫСТАВЛЕНИЕ ОЦЕНОК ---
    const ENABLE_AUTOFILL_MARKS_BTN = false;
    function injectAutoFillBtn(isFinals) {
        if (!ENABLE_AUTOFILL_MARKS_BTN) {
            document.getElementById('mesh-autofill-panel')?.remove();
            return;
        }
        const panelBody = document.querySelector('#mesh-validator-ui #msh-val-body');
        if(!panelBody) return;
        
        let btnContainer = document.getElementById('mesh-autofill-panel');
        if (!btnContainer) {
            btnContainer = document.createElement('div');
            btnContainer.id = 'mesh-autofill-panel';
            btnContainer.style.cssText = 'margin-top: 10px; padding-top: 10px; border-top: 1px solid rgba(0,0,0,0.1);';
            panelBody.appendChild(btnContainer);
        }
        
        let b = document.getElementById('msh-af-btn');
        if(!b) { 
            b = document.createElement('button'); 
            b.id = 'msh-af-btn'; 
            b.style.cssText = 'width:100%;justify-content:center;padding:6px;background:#f39c12;border:none;border-radius:6px;color:#fff;font-weight:700;cursor:pointer;font-size:12px;box-shadow:0 2px 5px rgba(0,0,0,0.2);transition:background-color 0.2s';
            btnContainer.appendChild(b); 
        }
        
        if(!valState.running) {
            b.className = 'mshhlpr-btn-animated'; 
            const targetText = isFinals ? '🤖 Выставить годовые' : '🤖 Выставить триместр';
            
            if (b.textContent !== targetText && b.textContent !== '⏹️ Остановить' && b.textContent !== '⏳ Остановка...') {
                b.textContent = targetText;
                b.classList.remove('mshhlpr-btn-animated'); void b.offsetWidth; b.classList.add('mshhlpr-btn-animated'); 
            }
            b.onclick = () => showAfConfirm(isFinals);
        }
    }
    
    function showAfConfirm(isFinals) {
        const { ov, close } = createModal('400px', `
            <div style="text-align:center; padding: 20px;">
                <div style="font-size:40px;margin-bottom:10px">🤖</div>
                <h3 style="margin:0 0 10px;color:#333">Автовыставление</h3>
                <p style="color:#666;font-size:13px;margin-bottom:20px">Вы точно хотите выставить <b>${isFinals?'годовые':'триместровые'}</b> оценки?</p>
                <div style="display:flex;gap:10px">
                    <button id="af-no" class="mshhlpr-universal-toggle-btn" style="flex:1;justify-content:center;background:#e74c3c !important;color:#fff;border:none">Отмена</button>
                    <button id="af-yes" class="mshhlpr-universal-toggle-btn" style="flex:1;justify-content:center;background:#27ae60 !important;color:#fff;border:none">Да, выставить</button>
                </div>
            </div>
        `, 'hidden');
        
        ov.querySelector('#af-no').onclick = close;
        ov.querySelector('#af-yes').onclick = () => { close(); executeAutoFill(isFinals); };
    }

    async function executeAutoFill(isFinals) {
        valState.running = true; valState.abort = false;
        const hdrAf = await getHeaders().catch(() => null);
        if (hdrAf?.aid) await ensureRoundingLoaded(hdrAf.aid);
        const b = document.getElementById('msh-af-btn');
        if(b) { b.className = 'mshhlpr-btn-danger'; b.style.cssText = 'width:100%;justify-content:center;padding:6px;border:none;border-radius:6px;font-weight:700;cursor:pointer;font-size:12px'; b.textContent = '⏹️ Остановить'; b.onclick = () => { valState.abort = true; b.textContent = '⏳ Остановка...'; b.disabled = true; }; }
        
        const activePointStudents = new Set();
        const gIdAf = getGroupId();
        if (gIdAf && hdrAf) {
            try {
                const mRes = await fetch(`${getApiBase()}/api/ej/core/teacher/v1/marks?group_ids=${gIdAf}&with_non_numeric_entries=true&per_page=1000&page=1`, { headers: { ...hdrAf, "x-mes-subsystem": "journalw" } });
                if (mRes.ok) {
                    const mRaw = await mRes.json();
                    const mList = Array.isArray(mRaw) ? mRaw : (mRaw?.marks || mRaw?.data || []);
                    mList.forEach(m => {
                        if (!m.deleted_by && !m.deleted_at && typeof isMeshActivePoint === 'function' && isMeshActivePoint(m)) {
                            activePointStudents.add(String(m.student_profile_id));
                        }
                    });
                }
            } catch (e) {}
        }

        let sC=0, skC=0, eC=0;
        for(const r of document.querySelectorAll('.f0eMcueVzidF1N9SAffu')) {
            if(valState.abort) break;
            const nEl = r.querySelector('td span[title]'); if(!nEl) continue;
            const mcEl = r.querySelector('div[data-test-id^="markCell-"], div[data-test-component^="markCell-"]');
            const stId = mcEl ? getTestId(mcEl).match(/markCell-(\d+)_/)?.[1] : null;
            if (stId && activePointStudents.has(String(stId))) { skC++; continue; }
            const d = analyzeStudentRow(r, isFinals);
            const skip = isFinals ? d.missingPeriod : (valCfg.minMarks > 0 && nEl.closest('div')?.classList.contains('mshhlpr-bg-error'));
            const exp = isFinals ? d.expectedYr : d.expected, cur = isFinals ? d.yrV : d.cur, tCell = isFinals ? d.yrC : d.fc;
            if(skip || !exp || !tCell || cur === exp) { skC++; continue; }
            
            await sleep(50); if(valState.abort) break;
            try { await emulate(tCell, exp); sC++; } catch(e) { eC++; }
        }
        valState.running = false; injectAutoFillBtn(isFinals);
        if(valState.abort) meshToast(`Остановлено!\nУспешно: ${sC}\nПропуск: ${skC}\nОшибок: ${eC}`, 'warning', { duration: 6000 }); else meshToast(`Готово!\nУспешно: ${sC}\nПропуск: ${skC}\nОшибок: ${eC}\n(рекомендуется обновить страницу)`, 'success', { duration: 6000 });
    }
    
    async function emulate(cell, m) {
        const div = cell.querySelector('div[data-test-id*="markCell"], div[data-test-component*="markCell"]') || cell.querySelector('div') || cell;
        const key = getTestId(div).replace('markCell-', '');
        div.scrollIntoView({ block: 'center', behavior: 'auto' });
        await sleep(50);

        const r = div.getBoundingClientRect(), opts = { bubbles: true, cancelable: true, view: window, clientX: r.left + 10, clientY: r.top + 10 };
        div.dispatchEvent(new MouseEvent('mouseover', opts));
        div.dispatchEvent(new MouseEvent('mousemove', opts));
        await sleep(100);

        (div.querySelector('.Gx2rJRRg8kbk0aLtCwLp') || div).click();

        let pop = null;
        for (let i = 0; i < 15 && !pop; i++) {
            await sleep(60);
            pop = document.querySelector(`div[data-test-id="markCellAlteration-${key}-FastPopup"], div[data-test-component="markCellAlteration-${key}-FastPopup"]`)
               || document.querySelector('div[data-test-id*="-FastPopup"], div[data-test-component*="-FastPopup"]');
        }
        if (!pop) throw new Error('FastPopup not found');

        const markBtn = pop.querySelector(`button[data-test-id$="-SimpleMark-${m}"], button[data-test-component$="-SimpleMark-${m}"]`);
        if (!markBtn) throw new Error('Mark btn not found');
        markBtn.click();
        await sleep(120);

        const saveBtn = pop.querySelector('button[data-test-id="FastSave"], button[data-test-component="FastSave"]');
        (saveBtn && !saveBtn.disabled ? saveBtn : pop.querySelector('button[data-test-id*="-FastPopup-iconButtonInPopover"], button[data-test-component*="-FastPopup-iconButtonInPopover"]'))?.click();
        await sleep(200);
    }

    // --- 4.2.5. ПОДСВЕТКА ИЗМЕНЁННЫХ ОЦЕНОК ---
    const normFio = s => String(s || '').trim().replace(/\s+/g, ' ').toLowerCase();

    const toDateIso = item => typeof normMeshIsoDate === 'function' ? normMeshIsoDate(item?.date || item?.iso_date_time || item) : '';

    function parseRuTs(str) {
        const m = String(str || '').trim().match(/^(\d{2})\.(\d{2})\.(\d{4})(?:\s+(\d{2}):(\d{2})(?::(\d{2}))?)?/);
        return m ? new Date(+m[3], +m[2] - 1, +m[1], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0)).getTime() : 0;
    }

    function parseMarkLogDetail(info, fallbackVal = '') {
        const str = String(info || '');
        const mvDel = str.match(/(удалена|восстановлена)\s+оценка(?:\s+([^\s(]+))?/i);
        if (mvDel) {
            const val = mvDel[2] || fallbackVal;
            return mvDel[1].toLowerCase() === 'удалена'
                ? (val ? `оценка ${val} → удалена` : 'оценка → удалена')
                : (val ? `оценка ${val} (восстановлена)` : 'оценка восстановлена');
        }
        const mOldNew = str.match(/Старые\s+значения:\s*(.+?)\.\s*Новые\s+значения:\s*(.+?)(?:\.\s*(?:"|$)|"|$)/i);
        if (mOldNew) {
            const p = s => ({
                val: s.match(/^\s*([^\s(]+)/)?.[1] || '',
                cf: s.match(/форма\s+контроля\s+(.+?)\s+с\s+весом\s+(\d+)/i)?.[1]?.trim() || '',
                w: s.match(/с\s+весом\s+(\d+)/i)?.[1] || ''
            });
            const o = p(mOldNew[1]), n = p(mOldNew[2]);
            const cfDiff = o.cf && n.cf && o.cf !== n.cf, wDiff = o.w && n.w && o.w !== n.w;
            if (o.val && n.val && o.val !== n.val) {
                const ext = [cfDiff && `${o.cf} → ${n.cf}`, wDiff && `вес ${o.w} → ${n.w}`].filter(Boolean);
                return `оценка ${o.val} → ${n.val}${ext.length ? ` (${ext.join(', ')})` : ''}`;
            }
            const v = n.val || o.val || fallbackVal;
            if (cfDiff && wDiff) return `оценка ${v}: ${o.cf} (вес ${o.w}) → ${n.cf} (вес ${n.w})`;
            if (cfDiff) return `оценка ${v}: ${o.cf} → ${n.cf}`;
            if (wDiff) return `оценка ${v}: вес ${o.w} → ${n.w}`;
            return v ? `оценка ${v} (изменена)` : 'оценка изменена';
        }
        return fallbackVal ? `оценка ${fallbackVal} (изменена)` : 'оценка изменена';
    }

    function formatChangeTooltip(entries) {
        if (!entries?.length) return '';
        const sorted = [...entries].sort((a, b) => (parseRuTs(a?.dateTime) || 9e15) - (parseRuTs(b?.dateTime) || 9e15));
        const seen = new Set(), lines = [];
        for (const e of sorted) {
            const dt = String(e?.dateTime || '').trim(), detail = String(e?.detail || '').trim();
            const who = e?.isMe ? (dt ? `изменено вами ${dt}` : 'изменено вами')
                : (e?.hasAccess && e?.actorName) ? (dt ? `изменено: ${e.actorName} ${dt}` : `изменено: ${e.actorName}`)
                : 'изменено другим пользователем';
            const line = detail ? `${detail} — ${who}` : who;
            if (!seen.has(line)) { seen.add(line); lines.push(line); }
        }
        return lines.length > 1 ? lines.map(l => `• ${l}`).join('\n') : (lines[0] || '');
    }

    async function resolveTeacherFioById(id, h, signal) {
        const numId = Number(id);
        if (!id || isNaN(numId)) return '';
        if (schoolCatalogCache.teacherMap.has(numId)) return schoolCatalogCache.teacherMap.get(numId);
        try {
            const r = await fetch(`${getApiBase()}/api/ej/core/teacher/v1/teacher_profiles/${numId}`, { headers: { ...h, 'x-mes-subsystem': 'teacherweb', 'accept': 'application/json' }, signal });
            if (r.ok) {
                const t = await r.json();
                const fio = (t.name || `${t.user?.last_name || ''} ${t.user?.first_name || ''} ${t.user?.middle_name || ''}`).trim();
                schoolCatalogCache.teacherMap.set(numId, fio);
                return fio;
            }
            if (!signal?.aborted) schoolCatalogCache.teacherMap.set(numId, '');
        } catch (e) {}
        return '';
    }

    function pushChangeEntry(map, key, entry) {
        if (!key) return;
        const list = map.get(key) || (map.set(key, []), map.get(key));
        if (map === changesState.cellMap) {
            const m = key.match(/^markCell-(\d+_\d+)_/);
            if (m) {
                const set = changesState.cellByLesson.get(m[1]) || (changesState.cellByLesson.set(m[1], new Set()), changesState.cellByLesson.get(m[1]));
                set.add(key);
            }
        }
        if (entry.markId && entry.fromLog) {
            const apiIdx = list.findIndex(x => x.markId === entry.markId && x.fromApi);
            if (apiIdx !== -1) list.splice(apiIdx, 1);
        }
        const dup = list.some(x => x.markId === entry.markId && x.dateTime === entry.dateTime && x.detail === entry.detail && x.isMe === entry.isMe && x.actorName === entry.actorName);
        if (!dup) list.push(entry);
    }

    function bindChangesTooltip() {
        if (window.__meshChangesTooltipBind) return;
        window.__meshChangesTooltipBind = true;
        const tip = document.getElementById('mshhlpr-changes-tooltip') || Object.assign(document.createElement('div'), { id: 'mshhlpr-changes-tooltip' });
        if (!tip.parentElement) document.body.appendChild(tip);
        let activeEl = null;
        const pos = ev => {
            const pad = 14, { width: w = 220, height: h = 36 } = tip.getBoundingClientRect();
            tip.style.left = `${ev.clientX + pad + w > window.innerWidth - 8 ? Math.max(8, ev.clientX - w - pad) : ev.clientX + pad}px`;
            tip.style.top = `${ev.clientY + pad + h > window.innerHeight - 8 ? Math.max(8, ev.clientY - h - pad) : ev.clientY + pad}px`;
        };
        document.addEventListener('mouseover', e => {
            const el = e.target.closest?.('[data-msh-change-tip]');
            if (!el || !changesCfg.isActive || !el.dataset.mshChangeTip) return;
            activeEl = el; tip.textContent = el.dataset.mshChangeTip; tip.style.display = 'block'; pos(e);
        });
        document.addEventListener('mousemove', e => { if (activeEl && tip.style.display === 'block') pos(e); });
        document.addEventListener('mouseout', e => { if (activeEl && (!e.relatedTarget || !activeEl.contains(e.relatedTarget))) { activeEl = null; tip.style.display = 'none'; } });
    }

    function clearChangedCellsHighlight() {
        document.querySelectorAll('td.mshhlpr-cell-changed').forEach(td => {
            td.classList.remove('mshhlpr-cell-changed', 'mshhlpr-cell-changed-foreign');
            delete td.dataset.mshChangeTip;
        });
        const stEl = document.getElementById('msh-chg-status');
        if (stEl) {
            delete stEl.dataset.mshChangeTip;
            stEl.style.cursor = '';
            stEl.style.borderBottom = '';
        }
        const tip = document.getElementById('mshhlpr-changes-tooltip');
        if (tip) tip.style.display = 'none';
    }

    function updateChangesStatusUi(text, tip = '') {
        changesState.statusText = text || '';
        const stEl = document.getElementById('msh-chg-status');
        if (!stEl) return;
        if (stEl.textContent !== changesState.statusText) stEl.textContent = changesState.statusText;
        if (tip) {
            if (stEl.dataset.mshChangeTip !== tip) stEl.dataset.mshChangeTip = tip;
            if (stEl.style.cursor !== 'help') stEl.style.cursor = 'help';
            if (stEl.style.borderBottom !== '1px dashed #94a3b8') stEl.style.borderBottom = '1px dashed #94a3b8';
        } else {
            if ('mshChangeTip' in stEl.dataset) delete stEl.dataset.mshChangeTip;
            if (stEl.style.cursor) stEl.style.cursor = '';
            if (stEl.style.borderBottom) stEl.style.borderBottom = '';
        }
    }

    function buildForeignSummaryTip(foreignByDate) {
        if (!foreignByDate.size) return '';
        return [...foreignByDate.entries()]
            .sort((a, b) => (parseRuTs(a[0]) || 9e15) - (parseRuTs(b[0]) || 9e15))
            .map(([dateStr, stMap]) => {
                const items = [...stMap.values()];
                const counts = new Map();
                items.forEach(({ last }) => counts.set(last, (counts.get(last) || 0) + 1));
                const names = items
                    .map(({ last, first }) => (counts.get(last) > 1 && first) ? `${last} ${first}` : last)
                    .sort((a, b) => a.localeCompare(b, 'ru'));
                return `${dateStr}: ${names.join(', ')}`;
            })
            .join('\n');
    }

    function applyChangedCellsHighlights() {
        if (!changesCfg.isActive) { clearChangedCellsHighlight(); return 0; }
        const activeBtn = Array.from(document.querySelectorAll('button[data-test-id^="JournalControlPanelView-journal"], button[data-test-component^="JournalControlPanelView-journal"]')).find(b => b.classList.contains('C0qHlb4C7fAcYrnlODD0'));
        const cMode = activeBtn ? getTestId(activeBtn) : 'JournalControlPanelView-journal';
        if (cMode === 'JournalControlPanelView-journalResults' || cMode === 'JournalControlPanelView-journalOneLesson') { clearChangedCellsHighlight(); return 0; }

        bindChangesTooltip();
        const cells = document.querySelectorAll('div[data-test-id^="markCell-"], div[data-test-component^="markCell-"]');
        const presentFullKeys = new Set();
        cells.forEach(c => { const t = getTestId(c); if (/^markCell-\d+_\d+_\d+$/.test(t)) presentFullKeys.add(t); });

        const tdInfoMap = new Map();
        cells.forEach(c => {
            const m = getTestId(c).match(/^markCell-(\d+)_(\d+)(?:_(\d+))?$/);
            const td = m && c.closest('td');
            if (!td) return;
            const [, stId, lessonId, cfId] = m;
            const fullKey = `markCell-${stId}_${lessonId}_${cfId || '0'}`;
            const orphan = [];
            if (!cfId || cfId === '0') {
                const keys = changesState.cellByLesson.get(`${stId}_${lessonId}`);
                if (keys) keys.forEach(k => { if (k !== fullKey && !presentFullKeys.has(k)) orphan.push(...(changesState.cellMap.get(k) || [])); });
            }
            const combined = [...(changesState.cellMap.get(fullKey) || []), ...orphan, ...(changesState.lessonCellMap.get(`${stId}_${lessonId}`) || [])];
            if (combined.length) {
                const prev = tdInfoMap.get(td);
                tdInfoMap.set(td, { entries: (prev?.entries || []).concat(combined), stId, lessonId });
            } else if (!tdInfoMap.has(td)) tdInfoMap.set(td, null);
        });

        let matchedCells = 0, foreignCount = 0;
        const foreignByDate = new Map();
        tdInfoMap.forEach((info, td) => {
            if (info?.entries?.length) {
                matchedCells++;
                const hasForeign = info.entries.some(e => !e.isMe);
                td.classList.add('mshhlpr-cell-changed');
                td.classList.toggle('mshhlpr-cell-changed-foreign', hasForeign);
                const tip = formatChangeTooltip(info.entries);
                if (td.dataset.mshChangeTip !== tip) td.dataset.mshChangeTip = tip;
                if (hasForeign) {
                    foreignCount++;
                    const dStr = changesState.lessonDates.get(Number(info.lessonId)) || 'Без даты';
                    const nameSpan = td.closest('tr')?.querySelector('td span[title]');
                    const rawName = (nameSpan?.childNodes[0]?.nodeValue || nameSpan?.textContent || classCache.profiles.find(p => String(p.id) === String(info.stId))?.shortName || '').trim();
                    const parts = rawName.split(/\s+/).filter(Boolean);
                    const last = parts[0] || `ID ${info.stId}`;
                    const first = parts[1] ? `${parts[1][0]}.` : '';
                    const stMap = foreignByDate.get(dStr) || (foreignByDate.set(dStr, new Map()), foreignByDate.get(dStr));
                    if (!stMap.has(info.stId)) stMap.set(info.stId, { last, first });
                }
            } else {
                td.classList.remove('mshhlpr-cell-changed', 'mshhlpr-cell-changed-foreign');
                if ('mshChangeTip' in td.dataset) delete td.dataset.mshChangeTip;
            }
        });
        if (changesState.loaded) {
            updateChangesStatusUi(`Изменено извне: ${foreignCount}${changesState.logsLoading ? ' (загрузка...)' : ''}`, buildForeignSummaryTip(foreignByDate));
            const logSig = `${changesState.groupId}|${cells.length}|${matchedCells}|${foreignCount}|${cMode}`;
            if (logSig !== changesState.lastLogSig) {
                changesState.lastLogSig = logSig;
                console.log('[МЭШ][journalTools][changes][API]', 'Подсветка применена:', { domCells: cells.length, matchedCells, foreignCount, cMode });
            }
        }
        return foreignCount;
    }

    async function loadChangedDataForGroup(groupId, forceRefresh = false) {
        if (!groupId || !changesCfg.isActive || (changesState.loading && !forceRefresh && changesState.groupId === groupId)) return;
        changesState.abortCtrl?.abort();
        const ctrl = new AbortController();
        Object.assign(changesState, { abortCtrl: ctrl, groupId, loading: true, loaded: false, logsLoading: false, lastLogSig: "" });
        changesState.cellMap.clear(); changesState.cellByLesson.clear(); changesState.lessonCellMap.clear(); changesState.lessonDates.clear();
        updateChangesStatusUi('⏳ Загрузка...');

        const apiJson = async (path, sub = 'journalw') => {
            const r = await fetch(`${getApiBase()}${path}`, { headers: { ...h, 'x-mes-subsystem': sub, 'accept': 'application/json' }, signal: ctrl.signal });
            if (!r.ok) { console.log('[МЭШ][journalTools][changes][API]', 'Ошибка запроса:', { path, status: r.status }); return null; }
            return r.json();
        };
        let h;
        try {
            h = await getHeaders();
            if (ctrl.signal.aborted) return;

            const aid = h.aid, now = new Date(), pad = n => String(n).padStart(2, '0');
            const todayIso = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`, y = now.getMonth() >= 8 ? now.getFullYear() : now.getFullYear() - 1;

            const [, groupRaw, schRaw, mRaw1] = await Promise.all([
                loadSchoolTeachersCatalog(h),
                apiJson(`/api/ej/plan/teacher/v1/groups/${groupId}`),
                apiJson(`/api/ej/plan/teacher/v1/schedule_items?academic_year_id=${aid}&group_ids=${groupId}&from=${y}-09-01&to=${y + 1}-08-31&page=1&per_page=300`),
                apiJson(`/api/ej/core/teacher/v1/marks?group_ids=${groupId}&with_deleted=true&per_page=1000&page=1`)
            ]);
            if (ctrl.signal.aborted) return;
            if (!h['profile-id'] && schoolCatalogCache.profileId) h['profile-id'] = String(schoolCatalogCache.profileId);

            const myProfileId = String(h['profile-id'] || schoolCatalogCache.profileId || ''), schoolId = schoolCatalogCache.schoolId;
            let myFio = schoolCatalogCache.myFio || (myProfileId && schoolCatalogCache.teacherMap.get(Number(myProfileId))) || '';
            if (!myFio && myProfileId) myFio = await resolveTeacherFioById(myProfileId, h, ctrl.signal);

            const groupData = groupRaw || {};
            const classUnitId = groupData.class_unit_id || groupData.class_unit?.id || classCache.classUnitId;
            const subjectId = groupData.subject_id, classLevelId = groupData.class_level_id || classCache.classLevelId;

            const dateIsoToLessonIds = new Map();
            (Array.isArray(schRaw) ? schRaw : schRaw?.schedule_items || []).forEach(item => {
                const iso = toDateIso(item);
                if (item.id && iso) {
                    const lid = Number(item.id);
                    dateIsoToLessonIds.set(iso, [...(dateIsoToLessonIds.get(iso) || []), lid]);
                    changesState.lessonDates.set(lid, `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`);
                }
            });

            const markIdToCell = new Map(), allMarks = [];
            const extractMarks = raw => Array.isArray(raw) ? raw : (raw?.marks || raw?.data || []);
            const firstPage = extractMarks(mRaw1);
            allMarks.push(...firstPage);
            if (firstPage.length === 1000) {
                for (let page = 2; page <= 5 && !ctrl.signal.aborted; page++) {
                    const mList = extractMarks(await apiJson(`/api/ej/core/teacher/v1/marks?group_ids=${groupId}&with_deleted=true&per_page=1000&page=${page}`));
                    if (!mList.length) break;
                    allMarks.push(...mList);
                    if (mList.length < 1000) break;
                }
            }
            if (ctrl.signal.aborted) return;

            const changedMarks = [], missingActorIds = new Set();
            for (const m of allMarks) {
                const cellKey = m.student_profile_id && m.schedule_lesson_id ? `markCell-${m.student_profile_id}_${m.schedule_lesson_id}_${m.control_form_id || 0}` : null;
                const lessonKey = m.student_profile_id && m.schedule_lesson_id ? `${m.student_profile_id}_${m.schedule_lesson_id}` : null;
                const mVal = m.name ? String(m.name).trim() : '';
                if (m.id && (cellKey || lessonKey)) markIdToCell.set(Number(m.id), { cellKey, lessonKey, markVal: mVal });

                const isDel = !!(m.deleted_by || m.delete_date || m.deleted_at), isMod = !!(m.restored_at || (m.updated_at && m.created_at && m.updated_at !== m.created_at));
                if (!isDel && !isMod) continue;
                const actorId = isDel ? (m.deleted_by || m.teacher_id) : (m.updated_by || m.teacher_id);
                const isMe = !!(actorId && myProfileId && String(actorId) === myProfileId);
                if (!isMe && actorId && !schoolCatalogCache.teacherMap.has(Number(actorId))) missingActorIds.add(Number(actorId));
                changedMarks.push({ m, cellKey, lessonKey, mVal, isDel, actorId, isMe });
            }

            if (missingActorIds.size) {
                await Promise.all([...missingActorIds].map(id => resolveTeacherFioById(id, h, ctrl.signal)));
                if (ctrl.signal.aborted) return;
            }

            for (const { m, cellKey, lessonKey, mVal, isDel, actorId, isMe } of changedMarks) {
                const actorName = isMe ? myFio : (actorId ? (schoolCatalogCache.teacherMap.get(Number(actorId)) || '') : '');
                const wTag = Number(m.weight) > 1 ? ` (вес ${m.weight})` : '';
                const detail = isDel ? (mVal ? `оценка ${mVal}${wTag} → удалена` : 'оценка → удалена')
                    : m.restored_at ? (mVal ? `оценка ${mVal}${wTag} (восстановлена)` : 'оценка восстановлена')
                    : (mVal ? `оценка → ${mVal}${wTag}` : 'оценка изменена');
                const entry = { markId: m.id ? Number(m.id) : null, fromApi: true, isMe, hasAccess: !!(isMe || actorName), actorName, dateTime: isDel ? (m.delete_date || m.deleted_at || m.updated_at || '') : (m.restored_at || m.updated_at || ''), detail };
                if (cellKey && m.control_form_id) pushChangeEntry(changesState.cellMap, cellKey, entry);
                else if (lessonKey) pushChangeEntry(changesState.lessonCellMap, lessonKey, entry);
            }

            const willLoadLogs = !!(schoolId && classUnitId && subjectId && typeof XLSX !== 'undefined');
            changesState.loaded = true;
            changesState.logsLoading = willLoadLogs;
            applyChangedCellsHighlights();

            let logsStatuses = [], allLogRows = [];
            if (willLoadLogs && !ctrl.signal.aborted) {
                const fmtD = off => { const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - off); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
                const windows = Array.from({ length: 4 }, (_, w) => ({ from: `${fmtD(w * 5 + 4)} 00:00:00`, to: `${fmtD(w * 5)} 23:59:59` }));

                const fetchLogRows = async (win, useTeacher) => {
                    const tCtrl = new AbortController(), onAbort = () => tCtrl.abort(), tid = setTimeout(() => tCtrl.abort(), 6000);
                    ctrl.signal.addEventListener('abort', onAbort, { once: true });
                    try {
                        const tParam = useTeacher && myProfileId ? `&teacher_id=${myProfileId}` : '';
                        const logHdr = { authorization: h.authorization, 'profile-id': String(h['profile-id'] || myProfileId || ''), 'x-mes-subsystem': 'teacherweb', 'x-mes-hostid': h['x-mes-hostid'] || '9', 'x-mes-roleid': h['x-mes-roleid'] || '9', aid: h.aid, accept: '*/*' };
                        const r = await fetch(`${getApiBase()}/api/ej/report/teacher/v1/logs/xlsx?school_id=${schoolId}${tParam}&class_unit_id=${classUnitId}&subject_id=${subjectId}&from_date=${encodeURIComponent(win.from)}&to_date=${encodeURIComponent(win.to)}`, { headers: logHdr, signal: tCtrl.signal });
                        if (!r.ok) {
                            const errTxt = await r.text().catch(() => '');
                            console.log('[МЭШ][journalTools][changes][API]', 'Ответ /logs/xlsx:', { status: r.status, useTeacher, body: errTxt.slice(0, 300) });
                            return { status: r.status, rows: [] };
                        }
                        const wb = XLSX.read(new Uint8Array(await r.arrayBuffer()), { type: 'array' }), ws = wb.Sheets[wb.SheetNames[0]];
                        if (!ws) return { status: 200, rows: [] };
                        const [maxR, maxC] = Object.keys(ws).reduce((m, k) => { if (k[0] !== '!') { const p = XLSX.utils.decode_cell(k); m[0] = Math.max(m[0], p.r); m[1] = Math.max(m[1], p.c); } return m; }, [0, 0]);
                        ws['!ref'] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: maxR, c: maxC } });
                        return { status: 200, rows: XLSX.utils.sheet_to_json(ws, { header: 1, defval: '', raw: false }).slice(1) };
                    } catch { return { status: 0, rows: [] }; }
                    finally { clearTimeout(tid); ctrl.signal.removeEventListener('abort', onAbort); }
                };

                const attPromise = classLevelId
                    ? apiJson(`/api/ej/core/teacher/v1/attendances?group_ids=${groupId}&class_level_id=${classLevelId}&academic_year_id=${aid}&start_at=01.09.${y}&stop_at=31.08.${y + 1}&page=1&per_page=1000`).catch(() => null)
                    : Promise.resolve(null);
                const [attList, res0] = await Promise.all([attPromise, fetchLogRows(windows[0], !!myProfileId)]);
                logsStatuses.push(res0.status);
                if (res0.status === 200) {
                    allLogRows.push(...res0.rows);
                    const rest = await Promise.all(windows.slice(1).map(w => fetchLogRows(w, !!myProfileId)));
                    rest.forEach(r => { logsStatuses.push(r.status); if (r.status === 200) allLogRows.push(...r.rows); });
                }

                if (!ctrl.signal.aborted && allLogRows.length) {
                    const activeAttLessonSet = new Set();
                    if (Array.isArray(attList)) attList.forEach(a => a.student_profile_id && a.schedule_lesson_id && activeAttLessonSet.add(`${a.student_profile_id}_${a.schedule_lesson_id}`));

                    allLogRows.sort((a, b) => parseRuTs(a[0]) - parseRuTs(b[0]));
                    const hasFullLogs = !myProfileId, attTimeline = new Map(), myNorm = normFio(myFio);

                    for (const [c0, c1, c2] of allLogRows) {
                        const dt = String(c0 || '').trim(), userFio = String(c1 || '').trim(), info = String(c2 || '').trim();
                        if (!info) continue;
                        const isMe = !!(myNorm && normFio(userFio) === myNorm) || (hasFullLogs === false && !!userFio);
                        const mN = info.match(/(поставлена|удалена)\s+Н\s+(?:ученику|у\s+ученика)\s+.+?\(profile_id:\s*(\d+)\).*?на\s+число\s*(\d{4}-\d{2}-\d{2})/i);
                        if (mN) {
                            const act = mN[1].toLowerCase() === 'поставлена' ? 'ADD' : 'DEL', pid = mN[2], ldate = mN[3];
                            if (act === 'DEL' || isMe) attTimeline.set(`${pid}_${ldate}`, { action: act, isMe });
                            if (act === 'DEL') (dateIsoToLessonIds.get(ldate) || []).forEach(lId => pushChangeEntry(changesState.lessonCellMap, `${pid}_${lId}`, { fromLog: true, isMe, hasAccess: true, actorName: userFio, dateTime: dt, detail: 'Н → удалена' }));
                        } else if (/(?:изменена|удалена|восстановлена)\s+оценка/i.test(info)) {
                            const mMid = info.match(/mark_id\s*=\s*(\d+)/i), mPid = info.match(/profile_id:\s*(\d+)/i), mDate = info.match(/на\s+дату\s*(\d{4}-\d{2}-\d{2})/i);
                            const mapped = mMid ? markIdToCell.get(Number(mMid[1])) : null;
                            const entry = { markId: mMid ? Number(mMid[1]) : null, fromLog: true, isMe, hasAccess: true, actorName: userFio, dateTime: dt, detail: parseMarkLogDetail(info, mapped?.markVal || '') };
                            if (mapped?.cellKey) pushChangeEntry(changesState.cellMap, mapped.cellKey, entry);
                            else if (mapped?.lessonKey) pushChangeEntry(changesState.lessonCellMap, mapped.lessonKey, entry);
                            else if (mPid && mDate) (dateIsoToLessonIds.get(mDate[1]) || []).forEach(lId => pushChangeEntry(changesState.lessonCellMap, `${mPid[1]}_${lId}`, entry));
                        }
                    }

                    attTimeline.forEach((ev, key) => {
                        if (ev.action !== 'ADD' || !ev.isMe) return;
                        const [pid, ldate] = key.split('_');
                        if (ldate && ldate <= todayIso) (dateIsoToLessonIds.get(ldate) || []).forEach(lId => {
                            if (!activeAttLessonSet.has(`${pid}_${lId}`)) pushChangeEntry(changesState.lessonCellMap, `${pid}_${lId}`, { isMe: false, hasAccess: false, actorName: '', dateTime: '', detail: 'Н → удалена' });
                        });
                    });
                }
            }

            if (ctrl.signal.aborted) return;
            changesState.logsLoading = false;
            console.log('[МЭШ][journalTools][changes][API]', 'Данные изменений загружены:', { groupId, myProfileId, schoolId, classUnitId, subjectId, aid, marksTotal: allMarks.length, marksChanged: changedMarks.length, logsMode: myProfileId ? 'teacher_id' : 'full', logsStatuses, logsRows: allLogRows.length, cellMapSize: changesState.cellMap.size, lessonCellMapSize: changesState.lessonCellMap.size });
            applyChangedCellsHighlights();
        } catch (e) {
            if (!ctrl.signal.aborted) {
                changesState.logsLoading = false;
                console.warn('[МЭШ][journalTools] Ошибка загрузки изменений:', e);
                updateChangesStatusUi('❌ Ошибка загрузки');
            }
        } finally {
            if (changesState.abortCtrl === ctrl) { changesState.loading = false; changesState.logsLoading = false; }
        }
    }

    function changedDataHighlight(container, groupId) {
        if (!advancedToolsOn || !container || !groupId) return;
        const syncUi = () => {
            const tog = document.getElementById('msh-chg-tog'), body = document.getElementById('msh-chg-body');
            if (tog) { tog.style.background = changesCfg.isActive ? '#4caf50' : '#ccc'; if (tog.firstElementChild) tog.firstElementChild.style.left = changesCfg.isActive ? '18px' : '2px'; }
            if (body) body.style.display = changesCfg.isActive ? 'block' : 'none';
        };
        if (!document.getElementById('mesh-changes-ui')) {
            const html = `
                <div id="mesh-changes-ui" class="mesh-unified-card" style="margin-top:10px;border-top:1px solid #ccc;padding-top:10px">
                    <div id="msh-chg-head" style="cursor:pointer;display:flex;justify-content:space-between;align-items:center;font-weight:700;color:#333;font-size:13px;gap:6px">
                        <div>Подсветка изменённых оценок</div>
                        <div id="msh-chg-tog" style="width:34px;height:18px;flex-shrink:0;background:${changesCfg.isActive ? '#4caf50' : '#ccc'};border-radius:10px;position:relative;transition:.3s">
                            <div style="width:14px;height:14px;background:#fff;border-radius:50%;position:absolute;top:2px;left:${changesCfg.isActive ? '18px' : '2px'};transition:.3s"></div>
                        </div>
                    </div>
                    <div id="msh-chg-body" style="display:${changesCfg.isActive ? 'block' : 'none'};margin-top:8px;font-size:11px;color:#555">
                        <div style="display:flex;justify-content:space-between;align-items:center;gap:6px">
                            <span id="msh-chg-status" style="line-height:1.3">${changesState.statusText || 'Изменено извне: 0'}</span>
                            <button id="msh-chg-refresh" title="Обновить данные об изменениях" style="border:1px solid #cbd5e1;background:#f8fafc;color:#334155;border-radius:5px;padding:2px 6px;font-size:11px;cursor:pointer;flex-shrink:0">🔄</button>
                        </div>
                    </div>
                </div>`;
            const anchor = document.getElementById('mesh-validator-ui') || document.getElementById('msh-cs-w');
            if (anchor?.parentElement === container) anchor.insertAdjacentHTML(anchor.id === 'mesh-validator-ui' ? 'afterend' : 'beforebegin', html);
            else container.insertAdjacentHTML('beforeend', html);

            document.getElementById('msh-chg-head').onclick = e => {
                if (['INPUT', 'BUTTON', 'LABEL'].includes(e.target.tagName)) return;
                changesCfg.isActive = !changesCfg.isActive; syncUi();
                const curGid = getGroupId() || groupId;
                if (changesCfg.isActive) (changesState.loaded && changesState.groupId === curGid) ? applyChangedCellsHighlights() : loadChangedDataForGroup(curGid);
                else { changesState.abortCtrl?.abort(); changesState.loading = false; clearChangedCellsHighlight(); }
            };
            document.getElementById('msh-chg-refresh').onclick = e => { e.stopPropagation(); if (changesCfg.isActive) loadChangedDataForGroup(getGroupId() || groupId, true); };
        }
        if (changesState.groupId !== groupId) {
            changesState.abortCtrl?.abort();
            Object.assign(changesState, { groupId, loading: false, loaded: false, logsLoading: false, lastLogSig: "" });
            changesState.cellMap.clear(); changesState.cellByLesson.clear(); changesState.lessonCellMap.clear(); changesState.lessonDates.clear();
            clearChangedCellsHighlight();
            changesCfg.isActive ? loadChangedDataForGroup(groupId) : updateChangesStatusUi('Изменено извне: 0');
        } else if (changesCfg.isActive) {
            changesState.loaded ? applyChangedCellsHighlights() : (!changesState.loading && loadChangedDataForGroup(groupId));
        } else clearChangedCellsHighlight();
    }

    // --- 4.3. ВИДЖЕТ РАСПИСАНИЯ КЛАССА НА СЕГОДНЯ ---
    const csCache = new Map(), grpCache = new Map();
    let csAbort = null;

    async function classScheduleWidget(container, groupId, targetIso = null) {
        if (!container || !groupId) return;

        const pad = n => String(n).padStart(2, '0');
        const now = new Date();
        const todayIso = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
        const todayDdmm = `${pad(now.getDate())}.${pad(now.getMonth() + 1)}`;
        const dayNames = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
        const mondayOffset = (now.getDay() + 6) % 7;
        const weekDays = dayNames.map((label, idx) => {
            const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - mondayOffset + idx);
            return { label, dayNum: d.getDate(), ddmm: `${pad(d.getDate())}.${pad(d.getMonth() + 1)}`, iso: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` };
        });

        let root = document.getElementById('msh-cs-w');
        if (!root) {
            const isCol = localStorage.getItem('msh_cs_col') === 'true';
            const html = `
                <div id="msh-cs-w" class="mesh-unified-card" style="margin-top:8px;border-top:1px solid #ccc;padding-top:6px;display:block;">
                    <div id="msh-cs-h" style="cursor:pointer;display:flex;justify-content:space-between;align-items:center;user-select:none;font-size:12px;font-weight:700;color:#333;">
                        <span>📅 Уроки класса на <span id="msh-cs-date-btn" class="msh-cs-date-btn" title="Выбрать день недели">сегодня</span></span>
                        <span id="msh-cs-ar" style="font-size:9px;color:#888;">${isCol ? '▶' : '▼'}</span>
                    </div>
                    <div id="msh-cs-days" class="msh-cs-days"></div>
                    <div id="msh-cs-b" style="display:${isCol ? 'none' : 'block'};margin-top:4px;"></div>
                </div>`;

            // Строгое позиционирование: ПОД тумблером показа изменений (или валидатором оценок)
            const anchorEl = document.getElementById('mesh-changes-ui') || document.getElementById('mesh-validator-ui');
            if (anchorEl && anchorEl.parentElement === container) {
                anchorEl.insertAdjacentHTML('afterend', html);
            } else {
                container.insertAdjacentHTML('beforeend', html);
            }

            root = document.getElementById('msh-cs-w');
            const h = document.getElementById('msh-cs-h'), b = document.getElementById('msh-cs-b'), ar = document.getElementById('msh-cs-ar');
            const dateBtn = document.getElementById('msh-cs-date-btn'), daysEl = document.getElementById('msh-cs-days');

            const renderDaysStrip = (activeIso) => {
                daysEl.innerHTML = weekDays.map(day => {
                    const cls = ['msh-cs-day', day.iso === todayIso ? 'is-today' : '', day.iso === activeIso ? 'is-selected' : ''].filter(Boolean).join(' ');
                    return `<button type="button" class="${cls}" data-iso="${day.iso}" title="${day.ddmm}"><span>${day.label}</span><b>${day.dayNum}</b></button>`;
                }).join('');
                daysEl.querySelectorAll('.msh-cs-day').forEach(btn => {
                    btn.onclick = (e) => {
                        e.stopPropagation();
                        daysEl.classList.remove('open');
                        if (b.style.display === 'none') {
                            b.style.display = 'block';
                            ar.textContent = '▼';
                        }
                        classScheduleWidget(container, Number(root.dataset.groupId) || groupId, btn.dataset.iso);
                    };
                });
            };

            dateBtn.onclick = (e) => {
                e.stopPropagation();
                renderDaysStrip(root.dataset.iso || todayIso);
                daysEl.classList.toggle('open');
            };

            h.onclick = (e) => {
                if (e.target.closest('#msh-cs-date-btn')) return;
                daysEl.classList.remove('open');
                const col = b.style.display !== 'none';
                b.style.display = col ? 'none' : 'block';
                ar.textContent = col ? '▶' : '▼';
                localStorage.setItem('msh_cs_col', col);
                scheduleSidebarGeometry();
            };
        } else {
            const anchorEl = document.getElementById('mesh-changes-ui') || document.getElementById('mesh-validator-ui');
            if (anchorEl && root.previousElementSibling !== anchorEl && anchorEl.parentElement === container) {
                anchorEl.after(root);
            }
        }

        const isNewGroup = root.dataset.groupId !== String(groupId);
        const iso = isNewGroup ? todayIso : (targetIso || root.dataset.iso || todayIso);

        // Не прерываем загрузку, если этот же класс и дата уже загружены или прямо сейчас загружаются
        if (!isNewGroup && root.dataset.iso === iso && (root.dataset.loaded === 'true' || root.dataset.loading === 'true')) return;
        root.dataset.groupId = String(groupId);
        root.dataset.iso = iso;
        root.dataset.loaded = 'false';
        root.dataset.loading = 'true';
        if (isNewGroup) document.getElementById('msh-cs-days')?.classList.remove('open');

        const isToday = iso === todayIso;
        const dateBtnEl = document.getElementById('msh-cs-date-btn');
        if (dateBtnEl) dateBtnEl.textContent = isToday ? 'сегодня' : `${iso.slice(8, 10)}.${iso.slice(5, 7)}`;

        const b = document.getElementById('msh-cs-b');
        if (csAbort) csAbort.abort();
        csAbort = new AbortController();

        const cKey = `${groupId}_${iso}`;

        const draw = (items) => {
            const curRoot = document.getElementById('msh-cs-w'), curB = document.getElementById('msh-cs-b');
            if (!curRoot || !curB || curRoot.dataset.groupId !== String(groupId) || curRoot.dataset.iso !== iso) return;
            curRoot.dataset.loaded = 'true';
            curRoot.dataset.loading = 'false';
            curRoot.style.display = 'block';
            scheduleSidebarGeometry();

            if (!items?.length) {
                curB.innerHTML = `<div style="font-size:11px;color:#94a3b8;padding:4px 2px;">На эту дату уроков нет</div>`;
                return;
            }

            const curM = now.getHours() * 60 + now.getMinutes();
            const myName = (document.getElementById('activeTeacherName')?.textContent || '').split(' ')[0].toLowerCase();
            const slots = {};
            items.forEach(l => (slots[l.num] = slots[l.num] || []).push(l));

            curB.innerHTML = `<table class="msh-cs-table">
                <tbody>${Object.entries(slots).map(([num, list]) => {
                    const f = list[0], isCur = isToday && curM >= f.start && curM <= f.end;
                    
                    // Проверяем деление на группы с одинаковым предметом
                    const firstSub = list[0].sub.trim().toLowerCase();
                    const isSameSubGroup = list.length > 1 && list.every(l => l.sub.trim().toLowerCase() === firstSub);

                    let lessonCellHtml = '';

                    if (isSameSubGroup) {
                        lessonCellHtml = `
                            <div class="msh-cs-row-top" style="margin-bottom:1px;">
                                <div class="msh-cs-sub-wrap">
                                    <span class="msh-cs-sub-text">${list[0].sub}</span>
                                </div>
                            </div>
                            <div style="display:flex;flex-direction:column;gap:1px;">
                                ${list.map(l => {
                                    const isMe = myName && l.rawTeacher.toLowerCase().includes(myName);
                                    return `
                                        <div class="msh-cs-row-top">
                                            <span style="font-size:9.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1;min-width:0;${isMe ? 'color:#2e7d32;font-weight:700;' : 'color:#555;'}">
                                                👤 ${l.teacher} ${isMe ? '<span style="font-size:8px;background:#2e7d32;color:#fff;padding:0 2px;border-radius:2px;">Вы</span>' : ''}
                                            </span>
                                            <span class="msh-cs-room">${l.room}</span>
                                        </div>`;
                                }).join('')}
                            </div>`;
                    } else {
                        lessonCellHtml = list.map((l, i) => {
                            const isMe = myName && l.rawTeacher.toLowerCase().includes(myName);
                            return `${i ? '<div style="border-top:1px dashed #94a3b8;margin:2px 0;"></div>' : ''}
                                <div class="msh-cs-row-top">
                                    <div class="msh-cs-sub-wrap">
                                        <span class="msh-cs-sub-text">${l.sub}</span>
                                    </div>
                                    <span class="msh-cs-room">${l.room}</span>
                                </div>
                                <div style="font-size:9.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;${isMe ? 'color:#2e7d32;font-weight:700;' : 'color:#555;'}">
                                    👤 ${l.teacher} ${isMe ? '<span style="font-size:8.5px;background:#2e7d32;color:#fff;padding:0 2px;border-radius:2px;">Вы</span>' : ''}
                                </div>`;
                        }).join('');
                    }

                    // Вывод времени друг под другом
                    const timeLines = (f.startStr && f.endStr) 
                        ? `<div style="line-height:1.05;">${f.startStr}</div><div style="line-height:1.05;opacity:0.85;">${f.endStr}</div>` 
                        : f.time;

                    return `<tr style="${isCur ? 'background:#e8f5e9;border-left:3px solid #2e7d32;' : ''}">
                        <td class="msh-cs-col-num" title="${isCur ? 'Урок идёт сейчас' : ''}">${isCur ? '<span style="color:#2e7d32;">●</span>' : `${num}.`}</td>
                        <td class="msh-cs-col-time" style="${isCur ? 'color:#2e7d32;font-weight:700;' : ''}">${timeLines}</td>
                        <td class="msh-cs-col-info">${lessonCellHtml}</td>
                    </tr>`;
                }).join('')}</tbody>
            </table>`;

            // Активация бегущей строки только при наведении курсора и только если название не поместилось
            curB.querySelectorAll('.msh-cs-sub-wrap').forEach(wrap => {
                wrap.addEventListener('mouseenter', () => {
                    const overflow = wrap.scrollWidth - wrap.clientWidth;
                    if (overflow > 2) {
                        const dur = Math.max(1.5, overflow / 35).toFixed(2);
                        wrap.style.setProperty('--msh-marquee-dist', `-${overflow + 6}px`);
                        wrap.style.setProperty('--msh-marquee-dur', `${dur}s`);
                        wrap.classList.add('msh-is-scrolling');
                    }
                });
                wrap.addEventListener('mouseleave', () => {
                    wrap.classList.remove('msh-is-scrolling');
                });
            });
        };

        if (csCache.has(cKey)) return draw(csCache.get(cKey));
        root.style.display = 'block';
        b.innerHTML = `<div style="font-size:11px;color:#94a3b8;padding:4px 2px;">⏳ Загрузка...</div>`;

        try {
            const h = await getHeaders();
            let unitId = (classCache.groupId === groupId && classCache.classUnitId) ? classCache.classUnitId : null;
            if (!unitId) {
                const gd = await (await fetch(`${getApiBase()}/api/ej/plan/teacher/v1/groups/${groupId}`, { headers: { ...h, "x-mes-subsystem": "journalw" }, signal: csAbort.signal })).json();
                unitId = gd.class_unit_id || gd.class_unit?.id;
                if (classCache.groupId === groupId) classCache.classUnitId = unitId;
            }
            if (!unitId) {
                root.dataset.loading = 'false';
                root.style.display = 'none';
                return;
            }

            const tid = setTimeout(() => csAbort.abort(), 10000);
            const [res, ecList] = await Promise.all([
                fetch(`${getApiBase()}/api/ej/plan/teacher/v1/schedule_items?academic_year_id=${h.aid}&class_unit_id=${unitId}&from=${iso}&to=${iso}&with_lesson_info=true&with_rooms_info=true&page=1&per_page=50&original=true`, { headers: { ...h, "x-mes-subsystem": "journalw" }, signal: csAbort.signal }),
                window.MeshEcApi?.loadSchedule({ apiBase: getApiBase(), aid: h.aid, classUnitIds: [unitId], className: classCache.className, from: iso, to: iso, headers: h, signal: csAbort.signal }).catch(() => []) || Promise.resolve([])
            ]);
            clearTimeout(tid);

            const raw = res.ok ? await res.json() : [];
            const list = [...(Array.isArray(raw) ? raw : (raw.schedule_items || [])), ...ecList];

            if (!list.length) {
                csCache.set(cKey, []);
                draw([]);
                return;
            }

            const missG = [...new Set(list.filter(l => !l.is_extracurricular).map(l => l.group_id).filter(id => id && !grpCache.has(id)))];
            if (missG.length) {
                const gData = await (await fetch(`${getApiBase()}/api/ej/plan/teacher/v1/groups?group_ids=${missG.join(',')}&academic_year_id=${h.aid}&per_page=100`, { headers: { ...h, "x-mes-subsystem": "journalw" }, signal: csAbort.signal })).json();
                (Array.isArray(gData) ? gData : (gData.groups || [])).forEach(g => grpCache.set(g.id, g.subject_name || '—'));
            }

            const csRoomMap = new Map();
            list.forEach(l => {
                const rNum = l.room_number || l.room_name || l.room?.number || l.room?.name;
                if (l.room_id && rNum) csRoomMap.set(Number(l.room_id), String(rNum));
            });
            const missRooms = [...new Set(list.filter(l => l.room_id && !csRoomMap.has(Number(l.room_id))).map(l => Number(l.room_id)))];
            if (missRooms.length && window.MeshEcApi?.resolveRooms) {
                const resolved = await window.MeshEcApi.resolveRooms({ apiBase: getApiBase(), roomIds: missRooms, headers: h, signal: csAbort.signal }).catch(() => new Map());
                resolved.forEach((v, k) => csRoomMap.set(k, v));
            }

            const regSlots = list
                .filter(l => !l.is_extracurricular && Array.isArray(l.time))
                .map(l => ({ num: Number(l.study_ordinal || l.lesson_number || 0), start: l.time[0] * 60 + l.time[1] }))
                .filter(s => s.num > 0)
                .sort((a, b) => a.start - b.start);

            const resolveLessonNum = (l, sM) => {
                if (l.study_ordinal || l.lesson_number) return Number(l.study_ordinal || l.lesson_number);
                if (sM > 0) {
                    const nearReg = regSlots.find(r => Math.abs(r.start - sM) <= 15);
                    if (nearReg) return nearReg.num;
                    const autoBells = Array.isArray(window.MESH_AUTO_BELLS) ? window.MESH_AUTO_BELLS : [];
                    const nearBell = autoBells.find(b => b.num && Math.abs(b.start - sM) <= 18);
                    if (nearBell) return nearBell.num;
                    if (regSlots.length) {
                        if (sM > regSlots[regSlots.length - 1].start) return regSlots[regSlots.length - 1].num + 1;
                        if (sM < regSlots[0].start) return Math.max(1, regSlots[0].num - 1);
                        const nextReg = regSlots.find(r => r.start > sM);
                        if (nextReg) return nextReg.num;
                    }
                }
                return Number(l.ec_ordinal || 1);
            };

            const parsed = list.map(l => {
                const sM = Array.isArray(l.time) ? l.time[0] * 60 + l.time[1] : 0, eM = sM + (l.duration || 40);
                const sStr = sM ? `${pad(Math.floor(sM/60))}:${pad(sM%60)}` : '';
                const eStr = sM ? `${pad(Math.floor(eM/60))}:${pad(eM%60)}` : '';
                return {
                    num: resolveLessonNum(l, sM),
                    start: sM, end: eM,
                    startStr: sStr,
                    endStr: eStr,
                    time: sM ? `${sStr}–${eStr}` : '—',
                    sub: l.is_extracurricular ? (l.subject_name || '—') : (grpCache.get(l.group_id) || l.subject_name || '—'),
                    room: (() => {
                        const raw = String(l.room_number || l.room_name || l.room?.number || l.room?.name || csRoomMap.get(Number(l.room_id)) || '').replace(/^(каб\.?|кабинет)\s*/i, '').trim();
                        const m = raw.match(/^(\d+[\wа-яА-ЯёЁ-]*)\b/);
                        return m ? m[1] : (raw || '—');
                    })(),
                    rawTeacher: l.teacher_name || '',
                    teacher: l.teacher_name ? l.teacher_name.split(/\s+/).map((p, i) => i ? p[0] + '.' : p).slice(0, 3).join(' ') : '—'
                };
            }).sort((a, b) => a.start - b.start || a.num - b.num);

            csCache.set(cKey, parsed);
            draw(parsed);
        } catch (e) {
            const curRoot = document.getElementById('msh-cs-w'), curB = document.getElementById('msh-cs-b');
            if (!curRoot || curRoot.dataset.groupId !== String(groupId) || curRoot.dataset.iso !== iso) return;
            curRoot.dataset.loading = 'false';
            if (e.name !== 'AbortError' && curB) {
                curRoot.style.display = 'block';
                curB.innerHTML = `<div style="font-size:11px;color:#ef4444;padding:4px 2px;">Не удалось загрузить расписание</div>`;
            }
        }
    }

    // --- 5. ВИЗУАЛЬНЫЕ УЛУЧШЕНИЯ И ПОДСВЕТКИ ---
    function highlights() {
        if (!window.__meshHLInited) window.__meshHLInited = true;

        let activeRow = null, activeBox = null;
        if (!window.__zenBind) {
            document.addEventListener('mouseover', e => {
                if (!getGroupId()) return;
                const row = e.target.closest('tr.f0eMcueVzidF1N9SAffu');
                if (row === activeRow) return;
                activeRow = row;
                activeBox?.classList.remove('mesh-zh');
                activeBox = row?.querySelector('td span[title]')?.parentElement || null;
                activeBox?.classList.add('mesh-zh');
            });
            window.__zenBind = true;
        }

        const d = new Date();
        const today = `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}`;
        const birthdayKids = classCache.profiles.filter(p => p.birthDate && p.birthDate.startsWith(today));

        document.querySelectorAll('.f0eMcueVzidF1N9SAffu').forEach(r => {
            const nameEl = r.querySelector('td span[title]');
            if (nameEl && birthdayKids.length > 0) {
                const currentText = (nameEl.childNodes[0]?.nodeValue || nameEl.textContent).trim();
                const kid = birthdayKids.find(k => currentText === k.shortName || currentText.startsWith(k.shortName));
                
                if (kid) {
                    if (!nameEl.querySelector('.msh-bday-tag')) {
                        const bdayTag = document.createElement('span');
                        bdayTag.className = 'msh-bday-tag';
                        bdayTag.textContent = ' 🎂';
                        bdayTag.style.pointerEvents = 'none';
                        nameEl.appendChild(bdayTag);
                        nameEl.title = `🎉 Сегодня день рождения! (${kid.birthDate})`;
                        nameEl.style.fontWeight = '700';
                        nameEl.style.color = '#d35400';
                    }
                }
            }

            const aS = Array.from(r.querySelectorAll('span')).find(s => /^\s*[2-5],\d{2}\s*$/.test(s.textContent));
            if (aS) {
                const aV = parseFloat(aS.textContent.replace(',', '.'));
                const ws = getWeightedMarks(r).reduce((acc, m) => acc + m.weight, 0); 
                const thr = typeof getMeshMarkThresholds === 'function' ? getMeshMarkThresholds(schoolRounding) : { min3: 2.51, min4: 3.51, min5: 4.51 };
                aS.classList.toggle('mshhlpr-rainbow-bg', !isNaN(aV) && calcRoundMark(aV) === 2);
                let tt = `Средний балл: ${aV}`;
                if (!isNaN(aV) && ws > 0) {
                    const t = aV < thr.min3 ? thr.min3 : aV < thr.min4 ? thr.min4 : aV < thr.min5 ? thr.min5 : 0;
                    if (t) { 
                        const n = Math.max(0, Math.ceil((t * ws - aV * ws) / (5 - t))); 
                        tt += `\n👉 До оценки ${t <= thr.min3 ? 3 : t <= thr.min4 ? 4 : 5} нужно пятёрок (с весом 1): ${n > 50 ? '>50' : n}`; 
                    }
                }
                aS.title = tt;
            }
        });
    }

    // --- 6. КАРТОЧКА УЧЕНИКА ---
    if (!window.__tooltipKillerInited) {
        new MutationObserver((muts) => {
            muts.forEach(m => m.addedNodes.forEach(n => {
                if (n.nodeType === 1 && n.classList.contains('MuiPopper-root') && n.getAttribute('role') === 'tooltip' && n.textContent.includes('Информация об учащемся')) {
                    n.style.setProperty('display', 'none', 'important');
                    n.style.setProperty('pointer-events', 'none', 'important');
                    n.style.setProperty('opacity', '0', 'important');
                }
            }));
        }).observe(document.body, { childList: true, subtree: true });
        window.__tooltipKillerInited = true;
    }

    if (!window.__studentCardBind) {
        document.addEventListener('click', async (e) => {
            const nameEl = e.target.closest('.f0eMcueVzidF1N9SAffu td:first-child span[title]');
            if (!nameEl) return;
            e.preventDefault(); 
            e.stopPropagation(); 
            
            const rawText = nameEl.childNodes[0]?.nodeValue || nameEl.textContent;
            openCustomStudentCard(rawText.trim());
        }, true);
        window.__studentCardBind = true;
    }

    async function openCustomStudentCard(studentName) {
        const groupId = getGroupId(); if (!groupId) return;

        const { ov, close } = createModal('400px', `
            <div style="padding: 40px; text-align: center;">
                <div class="mshhlpr-loader-icon">⏳</div>
                <h3 style="margin: 0; color: #2e7d32;">Сбор данных: ${studentName}...</h3>
            </div>
        `);

        try {
            const h = await getHeaders();
            let studentId = null;

            if (!classCache.isLoaded || classCache.groupId !== groupId) await ensureClassLoaded(groupId);
            
            let cachedStudent = classCache.profiles.find(p => 
                p.name === studentName || 
                p.shortName === studentName || 
                studentName.startsWith(p.shortName) || 
                p.name.startsWith(studentName)
            );

            if (!cachedStudent?.id) throw new Error('Не удалось найти ученика в списке класса.');
            studentId = cachedStudent.id;

            const raw = cachedStudent?.raw || (await (await fetch(`${getApiBase()}/api/ej/core/teacher/v1/student_profiles/${studentId}?with_user_info=true&with_parents=true&with_mentors=true&with_attendances_count=true&with_archived_groups=true`, { headers: { ...h, "x-mes-subsystem": "teacherweb" } })).json());
            const mentorName = (classCache.mentorName && !/загрузка|ошибка|не назначен|^—$/i.test(classCache.mentorName))
                ? classCache.mentorName
                : (findMentorInList(raw?.mentors)
                    || findMentorInList(raw?.class_unit?.mentors)
                    || findMentorInList(raw?.class_unit?.curators)
                    || findMentorInList(raw?.curators)
                    || findMentorInList(raw?.mentor)
                    || 'Не назначен');
            if (mentorName && mentorName !== 'Не назначен') {
                classCache.mentorName = mentorName;
                const sbNameEl = document.getElementById('mshhlpr-mentor-name');
                if (sbNameEl && /загрузка|не назначен|^—$/i.test(sbNameEl.textContent || '')) {
                    sbNameEl.textContent = mentorName;
                    sbNameEl.title = mentorName;
                }
            }
            
            const source = raw.user || raw.person || raw;
            const studentPersonId = raw.person_id || source.person_id || '';
            const fio = source.full_name || raw.user_name || `${source.last_name} ${source.first_name} ${source.middle_name || ''}`.trim();
            let peGroup = '—';
            if (raw.physical_training_group_id) peGroup = {1:'Основная (1)', 2:'Подгот-ая (2)', 3:'Спец. А (3)', 4:'Спец. Б (4)'}[raw.physical_training_group_id] || `Группа ${raw.physical_training_group_id}`;

            let parentsHtml = (raw.parents || []).map(p => `
                <div class="mshhlpr-parent-card">
                    <div style="display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: 8px; flex-wrap: wrap;">
                        <div style="font-weight: bold; color: #2e7d32; font-size: 16px; min-width: 0;">👥 ${p.type || 'Родитель'}: ${p.name || 'Имя не указано'}</div>
                        <a data-msh-max-person-id="${p.person_id || p.user?.person_id || ''}" data-msh-max-variant="parent" target="_blank" rel="noopener noreferrer" style="display: none; align-items: center; gap: 4px; background: #eef2ff; color: #3b5bdb; border: 1px solid #c7d2fe; border-radius: 6px; padding: 4px 10px; font-size: 13px; font-weight: 600; text-decoration: none; white-space: nowrap; flex-shrink: 0;">💬 Написать в MAX</a>
                    </div>
                    <div style="font-size: 15px; color: #444; display: grid; grid-template-columns: 1fr 1fr; gap: 8px;">
                        <div>📞 ${p.phone_number || '—'}</div>
                        <div>📧 ${p.email ? `<a href="mailto:${p.email}" style="color: #2e7d32;">${p.email}</a>` : '—'}</div>
                        <div style="grid-column: span 2; font-size: 14px; color: #777;">СНИЛС: ${p.snils || '—'}</div>
                    </div>
                </div>
            `).join('') || '<div style="color: #999; font-style: italic; font-size: 15px;">Информация о представителях отсутствует.</div>';

            ov.innerHTML = `<div class="mshhlpr-modal-content" style="width: 900px; max-width: 95vw; max-height: 90vh; display: flex; flex-direction: column; padding: 0;">
                <div class="mshhlpr-modal-header" style="padding: 25px 30px; flex-direction: column; align-items: flex-start; position: relative; flex-shrink: 0;">
                    <button class="mshhlpr-modal-close" style="position: absolute; top: 15px; right: 20px;">×</button>
                    <div style="font-size: 14px; opacity: 0.8; margin-bottom: 8px;">Карточка ученика</div>
                    <h2 style="margin: 0; font-size: 28px; color: white;">${fio}</h2>
                    <div style="display: flex; gap: 12px; margin-top: 15px; width: 100%; align-items: center; flex-wrap: wrap;">
                        <span class="mshhlpr-badge mshhlpr-badge-green" style="background: rgba(255,255,255,0.2); color: white; border: none; padding: 8px 14px; font-size: 14px;">🎓 Класс: ${raw.class_unit?.name || classCache.className || '—'}</span>
                        <span class="mshhlpr-badge mshhlpr-badge-green" style="background: rgba(255,255,255,0.2); color: white; border: none; padding: 8px 14px; font-size: 14px;">👨‍🏫 Кл. рук: ${mentorName}</span>
                        <div style="margin-left: auto; display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
                            <a data-msh-max-person-id="${studentPersonId}" data-msh-max-variant="header" target="_blank" rel="noopener noreferrer" style="display: none; text-decoration: none;">
                                <button type="button" class="mshhlpr-universal-toggle-btn" style="background: rgba(255,255,255,0.95) !important; color: #3b5bdb !important; border: none !important; padding: 8px 16px !important; cursor: pointer; font-size: 14px !important; white-space: nowrap;">💬 Написать в MAX</button>
                            </a>
                            <a href="${window.location.origin}/teacher/group-management/student-card/${raw.id}" target="_blank" style="text-decoration: none;">
                                <button class="mshhlpr-universal-toggle-btn" style="background: white !important; color: #2e7d32 !important; border: none !important; padding: 8px 16px !important; cursor: pointer; font-size: 14px !important;">🔗 Открыть профиль</button>
                            </a>
                        </div>
                    </div>
                </div>
                <div class="mshhlpr-modal-body" style="flex-direction: column; padding: 30px; background: #f8f9fa; gap: 25px; overflow-y: auto;">
                    <div class="mshhlpr-grid-2">
                        <div class="mshhlpr-info-card">
                            <h4 class="mshhlpr-info-title">Личные данные</h4>
                            <div class="mshhlpr-info-row">
                                <div class="mshhlpr-info-label">Возраст:</div> <div><b>${raw.age ? raw.age+' лет' : '—'}</b></div>
                                <div class="mshhlpr-info-label">Пол:</div> <div><b>${(source.sex||raw.sex)==='male'?'👦 Муж':((source.sex||raw.sex)==='female'?'👧 Жен':'—')}</b></div>
                                <div class="mshhlpr-info-label">Дата рожд:</div> <div><b>${source.birth_date || raw.birth_date || '—'}</b></div>
                                <div class="mshhlpr-info-label">СНИЛС:</div> <div style="font-family: monospace;">${raw.snils || '—'}</div>
                                <div class="mshhlpr-info-label">Телефон:</div> <div><b>${source.phone_number || raw.phone_number || '<span style="color:#999;">Нет</span>'}</b></div>
                                <div class="mshhlpr-info-label">Email:</div> <div><b>${source.email || raw.email || '<span style="color:#999;">Нет</span>'}</b></div>
                            </div>
                        </div>
                        <div class="mshhlpr-info-card">
                            <h4 class="mshhlpr-info-title">Школьная информация</h4>
                            <div class="mshhlpr-info-row">
                                <div class="mshhlpr-info-label">Логин МЭШ:</div> <div style="font-family: monospace; font-weight: bold; color: #2e7d32;">${raw.gusoev_login || '<span style="color:#999;">—</span>'}</div>
                                <div class="mshhlpr-info-label">Пропуски:</div> <div><b style="color: ${(raw.non_attendance||0) > 30 ? '#e74c3c' : '#333'};">${raw.non_attendance || 0}</b></div>
                                <div class="mshhlpr-info-label">Группа здоровья:</div> <div><b>${peGroup}</b></div>
                                <div class="mshhlpr-info-label">ID в МЭШ:</div> <div style="font-size: 13px; color: #aaa;">${raw.id}</div>
                            </div>
                        </div>
                    </div>
                    <div>
                        <h4 class="mshhlpr-info-title">Семья / Представители</h4>
                        ${parentsHtml}
                    </div>
                </div>
            </div>`;
            ov.querySelector('.mshhlpr-modal-close').onclick = close;
            window.hydrateMeshMaxButtons?.(ov);
        } catch (e) {
            ov.innerHTML = `<div class="mshhlpr-modal-content" style="width: 400px; padding: 30px; text-align: center;"><h3 style="color: #e74c3c; margin-top: 0;">❌ Ошибка загрузки</h3><p style="font-size: 14px; color: #555;">${e.message}</p><button class="mshhlpr-universal-toggle-btn" style="margin-top: 15px; justify-content: center; background: #e74c3c !important;" onclick="this.closest('.mshhlpr-modal-overlay').remove()">Закрыть</button></div>`;
        }
    }

    // --- 7. МАССОВОЕ ВЫСТАВЛЕНИЕ ОЦЕНКИ ("ВСЕМ") ---
    const cfCache = new Map();
    let bulkPopObs = null;
    const toArr = (raw, key) => Array.isArray(raw) ? raw : (raw?.[key] || raw?.data || []);

    const getMarkBtns = card => Array.from(card.querySelectorAll('button[data-test-id^="FastMarkCard-SimpleMark-"], button[data-test-component^="FastMarkCard-SimpleMark-"]')).filter(b => !b.disabled);
    const getSelectedMark = card => {
        const btns = getMarkBtns(card);
        const freq = new Map();
        btns.forEach(b => freq.set(b.className, (freq.get(b.className) || 0) + 1));
        const sel = btns.find(b => b.getAttribute('aria-pressed') === 'true' || (btns.length > 1 && freq.get(b.className) === 1));
        return sel ? (getTestId(sel).match(/SimpleMark-(.+)$/)?.[1] || sel.textContent.trim()) : '';
    };
    const getCfText = pop => {
        const t = (pop.querySelector('[data-test-id="FastSelectControlForm-selectSingleChoiseOptionText"], [data-test-component="FastSelectControlForm-selectSingleChoiseOptionText"]')?.textContent || '').trim();
        return t && !/выберите форму контроля/i.test(t) ? t : '';
    };

    async function resolveControlForm(h, groupId, popupCfId, cfText) {
        const cKey = `${groupId}|${h.aid}`;
        let list = cfCache.get(cKey);
        if (!list) {
            let schoolId = classCache.groupData?.school_id || classCache.profiles.find(p => p.raw?.school_id)?.raw?.school_id || schoolCatalogCache.schoolId;
            if (!schoolId) { await loadSchoolTeachersCatalog(h); schoolId = schoolCatalogCache.schoolId; }
            let eduId = classCache.groupData?.education_level_id || classCache.profiles.find(p => p.raw?.education_level_id)?.raw?.education_level_id;
            if (!eduId && classCache.classLevelId) {
                const r = await fetch(`${getApiBase()}/api/ej/core/teacher/v1/class_levels`, { headers: { ...h, "x-mes-subsystem": "teacherweb" } });
                if (r.ok) eduId = toArr(await r.json(), 'class_levels').find(l => Number(l.id) === Number(classCache.classLevelId))?.education_level_id;
            }
            const qs = new URLSearchParams({ academic_year_id: String(h.aid), with_grade_system: 'true', with_deleted: 'false', page: '1', per_page: '1000' });
            if (schoolId) qs.set('school_id', String(schoolId));
            if (classCache.groupData?.subject_id) qs.set('subject_id', String(classCache.groupData.subject_id));
            if (eduId) qs.set('education_level_id', String(eduId));
            const r = await fetch(`${getApiBase()}/api/ej/core/teacher/v1/control_forms?${qs}`, { headers: { ...h, "x-mes-subsystem": "teacherweb" } });
            if (!r.ok) throw new Error(`Ошибка загрузки форм контроля (${r.status})`);
            list = toArr(await r.json(), 'control_forms');
            cfCache.set(cKey, list);
        }
        const norm = cfText.toLowerCase();
        const cf = (popupCfId > 0 && list.find(c => Number(c.id) === popupCfId && (c.name || '').trim().toLowerCase() === norm))
            || list.find(c => (c.name || '').trim().toLowerCase() === norm)
            || (popupCfId > 0 ? list.find(c => Number(c.id) === popupCfId) : null);
        if (!cf?.id) throw new Error(`Форма контроля «${cfText}» не найдена`);
        return { id: cf.id, grade_system_id: cf.grade_system_id || cf.grade_system?.id || 1 };
    }

    async function applyBulkMarks({ groupId, lessonId, popupCfId, cfText, markVal, comment, presentOnly, statusEl }) {
        const [h] = await Promise.all([getHeaders(), ensureClassLoaded(groupId)]);
        const api = `${getApiBase()}/api/ej/core/teacher/v1`;

        const domIds = [], seen = new Set(), absentSet = new Set();
        document.querySelectorAll(`div[data-test-id^="markCell-"][data-test-id*="_${lessonId}"], div[data-test-component^="markCell-"][data-test-component*="_${lessonId}"]`).forEach(c => {
            const m = getTestId(c).match(/^markCell-(\d+)_(\d+)(?:_\d+)?$/);
            if (!m || Number(m[2]) !== lessonId) return;
            const stId = Number(m[1]);
            if (!seen.has(stId)) { seen.add(stId); domIds.push(stId); }
            if (presentOnly && /^н(\s|$)/i.test((c.textContent || '').trim())) absentSet.add(stId);
        });
        const allIds = domIds.length ? domIds : classCache.profiles.map(p => Number(p.id)).filter(Boolean);
        if (!allIds.length) throw new Error('Не найден список учеников');

        const lvl = classCache.classLevelId || classCache.profiles.find(p => p.classLevelId)?.classLevelId;
        const dt = new Date(), y = dt.getMonth() >= 8 ? dt.getFullYear() : dt.getFullYear() - 1;
        const [cf, mRes, aRes] = await Promise.all([
            resolveControlForm(h, groupId, popupCfId, cfText),
            fetch(`${api}/marks?group_ids=${groupId}&schedule_lesson_ids=${lessonId}&per_page=1000&page=1`, { headers: { ...h, "x-mes-subsystem": "journalw" } }),
            presentOnly && lvl
                ? fetch(`${api}/attendances?group_ids=${groupId}&class_level_id=${lvl}&academic_year_id=${h.aid}&start_at=01.09.${y}&stop_at=31.08.${y + 1}&page=1&per_page=1000`, { headers: { ...h, "x-mes-subsystem": "journalw" } })
                : Promise.resolve(null)
        ]);
        if (!mRes.ok) throw new Error(`Ошибка загрузки оценок (${mRes.status})`);

        const existingBySt = new Map();
        toArr(await mRes.json(), 'marks').forEach(m => {
            if (!m.deleted_at && !m.deleted_by && Number(m.schedule_lesson_id) === lessonId && Number(m.control_form_id) === Number(cf.id) && !existingBySt.has(Number(m.student_profile_id))) {
                existingBySt.set(Number(m.student_profile_id), m);
            }
        });
        if (aRes?.ok) {
            toArr(await aRes.json(), 'attendances').forEach(a => {
                if (Number(a.schedule_lesson_id) === lessonId) absentSet.add(Number(a.student_profile_id));
            });
        }

        const targets = presentOnly ? allIds.filter(id => !absentSet.has(id)) : allIds;
        let done = 0, skipped = 0, failed = 0;
        const twHeaders = { ...h, "x-mes-subsystem": "teacherweb" };

        for (let i = 0; i < targets.length; i += 4) {
            const batch = targets.slice(i, i + 4);
            await Promise.all(batch.map(async stId => {
                const ex = existingBySt.get(stId);
                if (ex && String(ex.name) === String(markVal) && (!comment || ex.comment === comment)) { skipped++; return; }
                const base = ex ? { ...ex } : {};
                delete base.created_at; delete base.updated_at;
                try {
                    const r = await fetch(ex?.id ? `${api}/marks/${ex.id}` : `${api}/marks`, {
                        method: ex?.id ? 'PUT' : 'POST',
                        headers: twHeaders,
                        body: JSON.stringify({
                            ...base, id: ex?.id, name: String(markVal), comment: comment || ex?.comment || '',
                            control_form_id: cf.id, student_profile_id: stId, schedule_lesson_id: lessonId,
                            mark_type_id: 1, is_point: false, point_date: null,
                            grade_origins: [{ grade_origin: String(markVal), grade_system_id: cf.grade_system_id }]
                        })
                    });
                    r.ok ? done++ : failed++;
                } catch { failed++; }
            }));
            statusEl.textContent = `⏳ Выставление: ${Math.min(i + batch.length, targets.length)} из ${targets.length}...`;
        }
        return { done, skipped, failed };
    }

    function openBulkMarkModal(ctx) {
        const esc = s => String(s).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
        const { ov, close } = createModal('380px', `
            <div class="mshhlpr-modal-header" style="padding:14px 18px;display:flex;justify-content:space-between;align-items:center;">
                <span style="font-size:15px;font-weight:700;color:#fff;">Выставить оценку «${esc(ctx.markVal)}»</span>
                <button class="mshhlpr-modal-close" style="background:none;border:none;color:#fff;font-size:20px;cursor:pointer;line-height:1;">&times;</button>
            </div>
            <div style="padding:16px 18px;display:flex;flex-direction:column;gap:12px;background:#fff;">
                <div style="font-size:13px;color:#334155;line-height:1.45;">
                    <div>Форма контроля: <b>${esc(ctx.cfText)}</b></div>
                    ${ctx.comment ? `<div style="margin-top:4px;color:#64748b;">Комментарий: «${esc(ctx.comment)}»</div>` : ''}
                </div>
                <div id="msh-bulk-status" style="font-size:12px;color:#475569;min-height:16px;">Кому выставить оценку за этот урок?</div>
                <div style="display:flex;flex-direction:column;gap:8px;">
                    <button type="button" id="msh-bulk-all" class="mshhlpr-btn mshhlpr-btn-primary" style="width:100%!important;">👥 Всем ученикам</button>
                    <button type="button" id="msh-bulk-present" class="mshhlpr-btn mshhlpr-btn-info" style="width:100%!important;">✅ Присутствующим</button>
                    <button type="button" id="msh-bulk-cancel" class="mshhlpr-confirm-btn mshhlpr-confirm-btn-cancel" style="width:100%;">Отмена</button>
                </div>
            </div>
        `);
        const statusEl = ov.querySelector('#msh-bulk-status');
        const closeBtn = ov.querySelector('.mshhlpr-modal-close');
        const [allBtn, presBtn, cancelBtn] = ['#msh-bulk-all', '#msh-bulk-present', '#msh-bulk-cancel'].map(s => ov.querySelector(s));
        let busy = false;
        ov.addEventListener('click', e => { if (busy && e.target === ov) e.stopImmediatePropagation(); }, true);
        cancelBtn.onclick = () => { if (!busy) close(); };

        const run = async (presentOnly) => {
            busy = true;
            allBtn.disabled = presBtn.disabled = cancelBtn.disabled = closeBtn.disabled = true;
            statusEl.style.color = '#475569';
            statusEl.textContent = '⏳ Подготовка данных...';
            try {
                const { done, skipped, failed } = await applyBulkMarks({ ...ctx, presentOnly, statusEl });
                statusEl.textContent = [`✅ Выставлено: ${done}`, skipped && `пропущено: ${skipped}`, failed && `ошибок: ${failed}`].filter(Boolean).join(', ');
                if (done > 0) setTimeout(() => location.reload(), 700);
                else { busy = false; cancelBtn.disabled = closeBtn.disabled = false; }
            } catch (e) {
                busy = false;
                statusEl.style.color = '#dc2626';
                statusEl.textContent = `❌ ${e?.message || e}`;
                allBtn.disabled = presBtn.disabled = cancelBtn.disabled = closeBtn.disabled = false;
            }
        };
        allBtn.onclick = () => run(false);
        presBtn.onclick = () => run(true);
    }

    function ensureBulkMarkButton() {
        const pop = document.querySelector('[data-test-id^="markCellAlteration-"][data-test-id$="-FastPopup"], [data-test-component^="markCellAlteration-"][data-test-component$="-FastPopup"]');
        if (!pop) { bulkPopObs?.disconnect(); bulkPopObs = null; return; }
        if (pop.dataset.mshBulkBound) return;

        const labelSpan = Array.from(pop.querySelectorAll('span')).find(s => /^Отметка\s*№\s*1$/i.test(s.textContent.trim()));
        let card = labelSpan?.parentElement;
        while (card && card !== pop && !getMarkBtns(card).length) card = card.parentElement;
        if (!labelSpan || !card) return;

        pop.dataset.mshBulkBound = '1';
        const btn = Object.assign(document.createElement('button'), { type: 'button', className: 'msh-bulk-mark-btn', textContent: 'Всем', disabled: true });
        labelSpan.after(btn);

        const updateBtn = () => {
            const next = !(getCfText(pop) && getSelectedMark(card));
            if (btn.disabled !== next) btn.disabled = next;
        };
        updateBtn();

        bulkPopObs?.disconnect();
        let rafId = 0;
        bulkPopObs = new MutationObserver(muts => {
            if (!document.body.contains(pop)) { bulkPopObs.disconnect(); bulkPopObs = null; return; }
            if (muts.every(m => m.target === btn) || rafId) return;
            rafId = requestAnimationFrame(() => { rafId = 0; if (document.body.contains(pop)) updateBtn(); });
        });
        bulkPopObs.observe(pop, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['class', 'aria-pressed'] });

        btn.onclick = e => {
            e.preventDefault(); e.stopPropagation();
            const m = getTestId(pop).match(/^markCellAlteration-(\d+)_(\d+)_(\d+)-FastPopup$/);
            const cfText = getCfText(pop), markVal = getSelectedMark(card), groupId = getGroupId();
            if (!groupId || !m?.[2] || !cfText || !markVal) return;
            const comment = (card.querySelector('textarea[name="comment"]')?.value || '').trim();
            openBulkMarkModal({ groupId, lessonId: Number(m[2]), popupCfId: Number(m[3]), cfText, markVal, comment });
        };
    }

    // --- 8. OBSERVER МАРШРУТИЗАТОР ---
    async function syncJournalUi(gId) {
        ensureClassLoaded(gId);
        const ui = modalWindows();
        if (ui?.body) {
            getMentor(ui.body, gId, ui.autoFitText);
            classLists(ui.body);
            if (isEcJournal()) {
                document.getElementById('mesh-validator-ui')?.remove();
                document.getElementById('mesh-changes-ui')?.remove();
                clearChangedCellsHighlight();
            } else {
                await marksValidator(ui.body, gId); // Строго перед расписанием
                if (advancedToolsOn) changedDataHighlight(ui.body, gId);
            }
            classScheduleWidget(ui.body, gId);
            lastGroupId = gId;
        }
        if (!isEcJournal()) {
            highlights();
            ensureBulkMarkButton();
        }
    }

    let isScheduled = false;
    const obs = new MutationObserver(() => {
        if (isScheduled || isMuted) return;
        isScheduled = true;
        requestAnimationFrame(async () => {
            const gId = getGroupId();
            if (gId) await syncJournalUi(gId);
            else {
                document.getElementById('mshhlpr-journal-sidebar')?.remove();
                document.querySelector('.mshhlpr-journal-board, .GMR0YmfCRS7L64NE4EFF')?.classList.remove('mshhlpr-has-sidebar-expanded', 'mshhlpr-has-sidebar-collapsed');
                clearChangedCellsHighlight();
                lastGroupId = null;
            }
            isScheduled = false;
        });
    });

    const setAdvancedTools = on => {
        const next = on === true;
        if (next === advancedToolsOn) return;
        advancedToolsOn = next;
        const gId = getGroupId();
        if (advancedToolsOn) {
            if (gId && !isEcJournal()) { changedDataHighlight(document.getElementById('mshhlpr-sidebar-body'), gId); scheduleSidebarGeometry(); }
        } else {
            changesCfg.isActive = false;
            changesState.abortCtrl?.abort();
            changesState.loading = changesState.logsLoading = false;
            document.getElementById('mesh-changes-ui')?.remove();
            clearChangedCellsHighlight();
        }
    };
    chrome.storage.local.get('advancedToolsEnabled', r => setAdvancedTools(r.advancedToolsEnabled));
    chrome.storage.onChanged.addListener((c, a) => { if (a === 'local' && c.advancedToolsEnabled) setAdvancedTools(c.advancedToolsEnabled.newValue); });

    const initGid = getGroupId();
    if (initGid) syncJournalUi(initGid);
    obs.observe(document.body, { childList: true, subtree: true });
};
// scripts/scheduleZipper.js

// Единый источник дефолтного расписания звонков для всего расширения
window.MESH_DEFAULT_BELLS = `1 урок 08:30-09:10\n2 урок 09:20-10:00\n3 урок 10:10-10:50\n4 урок 11:05-11:45\n5 урок 12:00-12:40\n6 урок 13:00-13:40\n7 урок 14:00-14:40\n8 урок 14:55-15:35\n9 урок 15:50-16:30\n10 урок 16:40-17:20\n11 урок 17:30-18:10\n12 урок 18:20-19:00`;

const SELECTORS = {
    scheduleAside: 'aside.rUlQ9EWlNWIMbbZh.Et14spNe2tEZiyY3',
    day: '.nkAfYFPTIKgFNq2L',
    lesson: '.e6ESIWCvYHQH3lOg',
    group: '.cdISCvPwy4Q2oujR > span:first-child, .As5rq3Q894A706VT',
    header: '.QN6g3q4k70_f36be',
    time: '.f98PG7hpc0sIR_eP span',
    btnHw: '[data-test-id*="Home-badgeStatus"], [data-test-component*="Home-badgeStatus"]',
    btnMark: '[data-test-id*="Book-badgeStatus"], [data-test-component*="Book-badgeStatus"]',
    ruler: '.kDceJpxARRwfSjiN',
    elasticWindow: '.mshhlpr-elastic-window',
    scheduleControls: '#mshhlpr-schedule-controls',
    zipToggle: '#mesh-zip-tgl',
    ndoToggle: '#mesh-ndo-tgl',
    scheduleCss: '#mshhlpr-sch-css',
    printButton: '#mesh-print-schedule-btn',
    cardInner: '.m0Kra9tNIDzJFtd8',
    timeRow: '.wwzPs6NXE0deYHCZ',
    cabinetMarker: '.HEbRoGG3le4LuAeo, .uejslo_PZAjKN3xN',
    dateLabel: 'span.BTBt1wRzNcfIB7cb',
    dayNameLabel: 'span.dILX7N_ZSccOqnJB',
    statPill: '.mshhlpr-stat-pill[data-msh-tip]',
    summaryHeader: '.BGhWmbpXf3A9L1IQ',
    customRuler: '#mshhlpr-custom-ruler-container',
    dayStatsInline: '.mshhlpr-day-stats-inline',
    totalMini: '.mshhlpr-total-mini',
    statStack: '.mshhlpr-stat-stack',
    settingsBtn: 'button[data-test-id="scheduleHeaderSettingsView"], button[data-test-component="scheduleHeaderSettingsView"]',
    toggleContainer: 'div[data-test-id="undefined-toggleContainer"], div[data-test-component="undefined-toggleContainer"]'
};

function readCabinetEnabled() {
    try {
        const p = JSON.parse(localStorage.getItem('schedule_settingsViewMainOptions') || 'null');
        if (typeof p?.isShowRoomNumber === 'boolean') return p.isShowRoomNumber;
    } catch {}
    return sessionStorage.getItem('msh_cabinet_enabled') !== 'false';
}
let isCabinetEnabled = readCabinetEnabled();

window.initScheduleZipper = function () {
    console.log('[МЭШ][scheduleZipper.js] Модуль расписания запущен.');

    const CONFIG = { NDO_KEYWORDS: ['ндо', 'на дому', 'индив'], DEFAULT_BELLS: window.MESH_DEFAULT_BELLS, CARD_HEIGHT: 64, MIN_CARD_HEIGHT: 54, MAX_CARD_HEIGHT: 92, CARD_GAP: 4, SEL: SELECTORS };
    let STATE = { zip: true, ndo: false }, BELLS_TEXT = '', PARSED_BELLS = [], ACTIVE_TEACHER = null;
    let mainObserver = null, isTogglingWeekend = false, debounceTimer = null, isProcessingDom = false, isActionClicking = false;
    let lastOpenWeekLogKey = null, lastStatsLogSig = null, lastWeekendSyncKey = null, lastFallbackBellsLogKey = null;

    const BELL_BY_NUM = new Map();
    const weekDataCache = new Map(), weekDataByRange = new Map(), weekDataInFlight = new Map(), weekDataFailedAt = new Map();
    const roomsCatalogCache = new Map(), roomsCatalogInFlight = new Map();
    const bellsTimetableCache = new Map(), bellsTimetableInFlight = new Map();

    const MONTHS_RU = { янв: 1, фев: 2, мар: 3, апр: 4, ма: 5, июн: 6, июл: 7, авг: 8, сен: 9, окт: 10, ноя: 11, дек: 12 };
    const DAY_ABBR_TO_NUM = { пн: 1, вт: 2, ср: 3, чт: 4, пт: 5, сб: 6, вс: 7 };
    const pad = n => String(n).padStart(2, '0');
    const fmtIso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    const getApiBase = () => (typeof getMeshApiBase === 'function' ? getMeshApiBase() : (window.getMeshApiBase?.() || location.origin));
    const normName = s => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();
    const isScheduleView = () => location.pathname.includes('/schedule') && !location.pathname.includes('/lesson');

    const timeToMins = str => {
        const m = String(str || '').match(/(\d{1,2})[:.](\d{2})/);
        return m ? (+m[1] * 60 + +m[2]) : null;
    };

    const parseRuMonth = word => {
        const w = String(word || '').toLowerCase().trim();
        for (const [k, m] of Object.entries(MONTHS_RU)) if (w.startsWith(k)) return m;
        return null;
    };

    const isoDayOfWeek = raw => {
        if (!raw) return 1;
        const m = String(raw).match(/^(\d{4})-(\d{2})-(\d{2})/);
        const d = m ? new Date(+m[1], +m[2] - 1, +m[3]) : new Date(raw);
        return Number.isNaN(d.getTime()) ? 1 : (d.getDay() || 7);
    };

    const getLessonStartMins = item => {
        if (Array.isArray(item?.time) && item.time.length >= 2) return +item.time[0] * 60 + +item.time[1];
        if (item?.iso_date_time) {
            const dt = new Date(item.iso_date_time);
            if (!Number.isNaN(dt.getTime())) return dt.getHours() * 60 + dt.getMinutes();
        }
        return null;
    };

    const isLessonPast = (item, dateIso) => {
        if (item?.iso_date_time) {
            const ts = new Date(item.iso_date_time).getTime();
            if (!Number.isNaN(ts)) return ts < Date.now();
        }
        if (dateIso) {
            const todayIso = fmtIso(new Date());
            if (dateIso !== todayIso) return dateIso < todayIso;
            const s = getLessonStartMins(item);
            if (s !== null) { const n = new Date(); return s < (n.getHours() * 60 + n.getMinutes()); }
        }
        return false;
    };

    async function getApiContext() {
        const apiBase = getApiBase();
        const auth = typeof getMeshAuthSession === 'function' ? await getMeshAuthSession() : null;
        if (!auth?.token) return null;
        let profileId = auth.profileId || '';
        if (!profileId && typeof getMeshSessionInfo === 'function') profileId = (await getMeshSessionInfo({ apiBase, token: auth.token }))?.profileId || '';
        const aid = typeof resolveMeshAcademicYearId === 'function' ? await resolveMeshAcademicYearId(auth.aid, { apiBase, token: auth.token, profileId }) : String(auth.aid || '14');
        return { apiBase, token: auth.token, profileId: String(profileId || ''), aid: String(aid || '14') };
    }

    async function fetchMeshJson(url, ctx, subs = ['teacherweb', 'journalw', 'teachermp']) {
        for (const sub of subs) {
            try {
                const res = await fetch(url, {
                    headers: { authorization: `Bearer ${ctx.token}`, ...(ctx.profileId ? { 'profile-id': ctx.profileId } : {}), aid: ctx.aid, 'x-mes-subsystem': sub, 'x-mes-hostid': '9', 'x-mes-roleid': '9', accept: 'application/json' }
                });
                if (res.ok) return await res.json();
            } catch {}
        }
        return null;
    }

    function cachedLoad(cache, inFlight, key, loader) {
        if (cache.has(key)) return cache.get(key);
        if (inFlight.has(key)) return inFlight.get(key);
        const p = loader().finally(() => inFlight.delete(key));
        inFlight.set(key, p);
        return p;
    }

    function weekBoundsFromDate(d) {
        const mon = new Date(d);
        mon.setHours(12, 0, 0, 0);
        mon.setDate(mon.getDate() - ((mon.getDay() || 7) - 1));
        const sun = new Date(mon);
        sun.setDate(mon.getDate() + 6);
        return { from: fmtIso(mon), to: fmtIso(sun) };
    }

    function parseDomWeekRange(refDate = new Date()) {
        const refYear = refDate.getFullYear(), refMonth = refDate.getMonth() + 1;
        const fixYear = (y, m) => (refMonth === 12 && m === 1) ? y + 1 : ((refMonth === 1 && m === 12) ? y - 1 : y);
        const headerText = (document.querySelector(`${SELECTORS.summaryHeader} ${SELECTORS.dateLabel}`)?.textContent || document.querySelector(SELECTORS.summaryHeader)?.textContent || '').trim();
        if (headerText) {
            const fullNums = [...headerText.matchAll(/(\d{2})\.(\d{2})\.(\d{4})/g)];
            if (fullNums.length >= 2) return weekBoundsFromDate(new Date(+fullNums[0][3], +fullNums[0][2] - 1, +fullNums[0][1], 12));
            const year = +(headerText.match(/\b(20\d{2})\b/)?.[1] || refYear);
            const mSame = headerText.match(/(\d{1,2})\s*[–\-—]\s*(\d{1,2})\s+([а-яё]+)\.?/i);
            const m = mSame ? parseRuMonth(mSame[3]) : null;
            if (m) return weekBoundsFromDate(new Date(fixYear(year, m), m - 1, +mSame[1], 12));
            const mDiff = headerText.match(/(\d{1,2})\s+([а-яё]+)\.?\s*[–\-—]\s*(\d{1,2})\s+([а-яё]+)\.?/i);
            const m1 = mDiff ? parseRuMonth(mDiff[2]) : null, m2 = mDiff ? parseRuMonth(mDiff[4]) : null;
            if (m1 && m2) return weekBoundsFromDate(new Date(m1 > m2 ? year - 1 : year, m1 - 1, +mDiff[1], 12));
        }
        for (const hdr of document.querySelectorAll(`${SELECTORS.summaryHeader} ${SELECTORS.header}`)) {
            const txt = (hdr.querySelector(SELECTORS.dateLabel)?.textContent || hdr.textContent || '').trim();
            const mDot = txt.match(/(\d{1,2})\.(\d{2})(?:\.(\d{4}))?/);
            if (mDot) return weekBoundsFromDate(new Date(mDot[3] ? +mDot[3] : fixYear(refYear, +mDot[2]), +mDot[2] - 1, +mDot[1], 12));
            const mWord = txt.match(/(\d{1,2})\s+([а-яё]+)\.?/i), mon = mWord ? parseRuMonth(mWord[2]) : null;
            if (mon) return weekBoundsFromDate(new Date(fixYear(refYear, mon), mon - 1, +mWord[1], 12));
        }
        return null;
    }

    function getOpenWeekRange() {
        let perfRange = null;
        try {
            const entries = performance.getEntriesByType?.('resource') || [];
            for (let i = entries.length - 1; i >= 0; i--) {
                const url = entries[i]?.name || '';
                if (!url.includes('schedule_items') || url.includes('class_unit_id=')) continue;
                const mFrom = url.match(/[?&]from=(\d{4}-\d{2}-\d{2})/), mTo = url.match(/[?&]to=(\d{4}-\d{2}-\d{2})/);
                if (mFrom && mTo && mFrom[1] < mTo[1]) {
                    const diff = Math.round((new Date(`${mTo[1]}T12:00:00`) - new Date(`${mFrom[1]}T12:00:00`)) / 86400000);
                    if (diff >= 4 && diff <= 8) { perfRange = { from: mFrom[1], to: mTo[1], source: 'performance_network' }; break; }
                }
            }
        } catch {}
        const domRange = parseDomWeekRange(perfRange ? new Date(`${perfRange.from}T12:00:00`) : new Date());
        if (domRange) return { ...domRange, source: 'dom_header' };
        if (perfRange) return perfRange;
        return { ...weekBoundsFromDate(new Date()), source: 'fallback_current_week' };
    }

    const fetchRoomsCatalog = ctx => cachedLoad(roomsCatalogCache, roomsCatalogInFlight, `${ctx.apiBase}_${ctx.aid}`, async () => {
        const map = new Map();
        const raw = await fetchMeshJson(`${ctx.apiBase}/api/ej/core/teacher/v1/rooms?per_page=300`, ctx);
        (Array.isArray(raw) ? raw : (raw?.rooms || raw?.data || [])).forEach(r => {
            const label = r?.id ? String(r.number || r.name || '').replace(/^(каб\.?|кабинет)\s*/i, '').trim() : '';
            if (label) map.set(+r.id, label);
        });
        roomsCatalogCache.set(`${ctx.apiBase}_${ctx.aid}`, map);
        return map;
    });

    const fetchBellsTimetables = (ctx, bellIds, bellWeights = null) => {
        const uniq = [...new Set((bellIds || []).map(Number).filter(Boolean))].sort((a, b) => a - b);
        if (!uniq.length) return Promise.resolve(null);
        const key = `${ctx.apiBase}|${uniq.join(',')}`;
        return cachedLoad(bellsTimetableCache, bellsTimetableInFlight, key, async () => {
            try {
                const raw = await fetchMeshJson(`${ctx.apiBase}/api/ej/core/teacher/v1/bells_timetables?ids=${uniq.join(',')}&include=bells_day_timetables`, ctx);
                const list = Array.isArray(raw) ? raw : (raw?.bells_timetables || raw?.data || []);
                if (!list.length) return null;
                if (bellWeights) list.sort((a, b) => (bellWeights.get(+b.id) || 0) - (bellWeights.get(+a.id) || 0));

                const byId = new Map(), byNum = new Map();
                list.forEach(tt => {
                    const dayMap = new Map();
                    (tt?.bells_day_timetables || []).forEach(dt => {
                        const bells = (dt?.bells || []).filter(b => b && b.is_lesson !== false).map(b => ({
                            num: +(b.study_ordinal || b.ordinal) || null,
                            start: timeToMins(b.begin_time),
                            end: timeToMins(b.end_time),
                            orig: b.begin_time && b.end_time ? `${String(b.begin_time).slice(0, 5)}-${String(b.end_time).slice(0, 5)}` : ''
                        })).filter(b => b.num && b.start !== null);
                        if (bells.length) {
                            dayMap.set(+(dt.day_number || dt.week_day_id || 0), bells);
                            bells.forEach(b => { if (!byNum.has(b.num)) byNum.set(b.num, b); });
                        }
                    });
                    if (dayMap.size) byId.set(+tt.id, dayMap);
                });
                const parsedBells = [...byNum.values()].sort((a, b) => a.num - b.num || a.start - b.start);
                if (!parsedBells.length) return null;
                const result = { byId, parsedBells };
                bellsTimetableCache.set(key, result);
                return result;
            } catch { return null; }
        });
    };

    async function fetchPresenceChunks(ctx, endpoint, lessonIds) {
        const map = new Map();
        const chunks = [];
        for (let i = 0; i < lessonIds.length; i += 150) chunks.push(lessonIds.slice(i, i + 150));
        await Promise.all(chunks.map(async chunk => {
            const raw = await fetchMeshJson(`${ctx.apiBase}/api/ej/core/teacher/v1/${endpoint}?lesson_schedule_item_ids=${chunk.join(',')}`, ctx);
            (Array.isArray(raw) ? raw : (raw?.data || [])).forEach(it => { if (it?.lesson_schedule_item_id) map.set(+it.lesson_schedule_item_id, it); });
        }));
        return map;
    }

    async function ensureWeekDataLoaded(weekRange) {
        const rangeKey = `${weekRange.from}_${weekRange.to}`;
        if (weekDataByRange.has(rangeKey)) return weekDataByRange.get(rangeKey);
        const failTs = weekDataFailedAt.get(rangeKey);
        if (failTs && Date.now() - failTs < 15000) return null;

        return cachedLoad(new Map(), weekDataInFlight, rangeKey, async () => {
            try {
                const ctx = await getApiContext();
                if (!ctx) { weekDataFailedAt.set(rangeKey, Date.now() - 12000); return null; }
                const cacheKey = `${ctx.aid}_${ctx.profileId}_${rangeKey}`;
                if (weekDataCache.has(cacheKey)) {
                    const cached = weekDataCache.get(cacheKey);
                    weekDataByRange.set(rangeKey, cached);
                    return cached;
                }
                if (lastOpenWeekLogKey !== cacheKey) {
                    lastOpenWeekLogKey = cacheKey;
                    console.log('[МЭШ][scheduleZipper][API] Определена открытая неделя расписания:', { from: weekRange.from, to: weekRange.to, source: weekRange.source, aid: ctx.aid, profileId: ctx.profileId });
                }

                const schJson = await fetchMeshJson(`${ctx.apiBase}/api/ej/plan/teacher/v1/schedule_items?academic_year_id=${ctx.aid}&teacher_id=${ctx.profileId}&from=${weekRange.from}&to=${weekRange.to}&with_course_calendar_info=true&with_group_class_subject_info=true&with_lesson_info=true&with_rooms_info=true&without_canceled_lesson=true&per_page=400`, ctx);
                if (!schJson) { weekDataFailedAt.set(rangeKey, Date.now()); return null; }

                const rawItems = Array.isArray(schJson) ? schJson : (schJson?.schedule_items || schJson?.data || []);
                const lessons = rawItems.filter(l => l && !l.cancelled && !l.is_canceled && !l.deleted_at).map((l, idx) => {
                    const dateIso = typeof normMeshIsoDate === 'function' ? normMeshIsoDate(l.iso_date_time || l.date || l.iso_date) : String(l.iso_date_time || l.date || l.iso_date || '').slice(0, 10);
                    const dayNum = +l.day_number || isoDayOfWeek(dateIso || l.iso_date_time);
                    const gName = String(l.group_name || l.group?.name || '').trim(), cName = String(l.class_unit_name || l.class_unit?.name || '').trim();
                    return {
                        ...l, _uid: l.id || `${dayNum}_${idx}`, _dateIso: dateIso, _dayNum: dayNum, _startMins: getLessonStartMins(l),
                        _groupNorm: normName(gName), _classNorm: normName(cName),
                        _isNdo: CONFIG.NDO_KEYWORDS.some(kw => gName.toLowerCase().includes(kw) || cName.toLowerCase().includes(kw)), _roomText: ''
                    };
                });

                const daysWithLessons = [...new Set(lessons.map(l => l._dayNum))].sort((a, b) => a - b);
                const bellTimetableIds = [...new Set(lessons.map(l => +l.bell_timetable_id).filter(Boolean))].sort((a, b) => a - b);
                const lessonIds = lessons.map(l => +l.id).filter(Boolean);
                console.log('[МЭШ][scheduleZipper][API] Загружены уроки недели из schedule_items:', { totalRaw: rawItems.length, activeLessons: lessons.length, daysWithLessons, bellTimetableIds });

                if (STATE.zip) checkAndSyncEmptyWeekends(Array.from(document.querySelectorAll(SELECTORS.day)), { cacheKey, lessons });

                const bellWeights = new Map();
                lessons.forEach(l => { const bid = +l.bell_timetable_id; if (bid && !l._isNdo) bellWeights.set(bid, (bellWeights.get(bid) || 0) + 1); });

                const [roomsMap, bellsData, hwPresenceMap, marksPresenceMap] = await Promise.all([
                    fetchRoomsCatalog(ctx), fetchBellsTimetables(ctx, bellTimetableIds, bellWeights),
                    fetchPresenceChunks(ctx, 'homework_presence', lessonIds), fetchPresenceChunks(ctx, 'marks/marks_presence', lessonIds)
                ]);

                let lessonsWithRooms = 0;
                lessons.forEach(l => {
                    const direct = String(l.room_number || l.room_name || l.room?.number || l.room?.name || '').replace(/^(каб\.?|кабинет)\s*/i, '').trim();
                    l._roomText = direct || (l.room_id ? (roomsMap.get(+l.room_id) || '') : '');
                    if (l._roomText) lessonsWithRooms++;
                });

                console.log('[МЭШ][scheduleZipper][API] Справочник кабинетов загружен и сопоставлен:', { roomsInCatalog: roomsMap.size, lessonsWithRooms });
                if (bellsData?.parsedBells?.length) console.log('[МЭШ][scheduleZipper][API] Расписание звонков получено из bells_timetables:', { timetableIds: bellTimetableIds, parsedBells: bellsData.parsedBells });
                console.log('[МЭШ][scheduleZipper][API] Получены статусы заполнения ДЗ и оценок:', { requestedLessons: lessonIds.length, homeworkPresenceCount: hwPresenceMap.size, marksPresenceCount: marksPresenceMap.size });

                const data = { cacheKey, rangeKey, lessons, bellsData, hwPresenceMap, marksPresenceMap };
                weekDataFailedAt.delete(rangeKey);
                weekDataCache.set(cacheKey, data);
                weekDataByRange.set(rangeKey, data);

                if (isScheduleView()) {
                    isProcessingDom = true;
                    runPipeline();
                    requestAnimationFrame(() => requestAnimationFrame(() => { isProcessingDom = false; }));
                }
                return data;
            } catch { weekDataFailedAt.set(rangeKey, Date.now()); return null; }
        });
    }

    function parseBellText(text) {
        return (text || '').split('\n').map(line => {
            const m = line.match(/(?:(\d+)\s*урок\s*)?(\d{1,2}[:.]\d{2})\s*-\s*(\d{1,2}[:.]\d{2})/i);
            const s = m ? timeToMins(m[2]) : null, e = m ? timeToMins(m[3]) : null;
            return (s !== null && e !== null) ? { num: m[1] ? parseInt(m[1], 10) : null, start: s, end: e, orig: `${m[2].replace('.', ':')}-${m[3].replace('.', ':')}` } : null;
        }).filter(Boolean).map((b, i) => ({ ...b, num: b.num || (i + 1) }));
    }

    function updateParsedBells(detectedBells = null) {
        PARSED_BELLS = (detectedBells?.length ? [...detectedBells] : parseBellText(BELLS_TEXT || CONFIG.DEFAULT_BELLS)).sort((a, b) => a.start - b.start);
        BELL_BY_NUM.clear();
        PARSED_BELLS.forEach(b => BELL_BY_NUM.set(b.num, b));
        if (detectedBells?.length) window.MESH_AUTO_BELLS = PARSED_BELLS;
    }

    const syncState = res => {
        ACTIVE_TEACHER = (typeof getMeshActiveTeacher === 'function' ? getMeshActiveTeacher(res) : res.activeTeacher) || 'default';
        const p = res.profiles?.[ACTIVE_TEACHER] || res.profiles?.undefined || {};
        STATE.zip = p.zipScheduleEnabled !== false;
        STATE.ndo = p.ndoHidden === true;
        BELLS_TEXT = p.bellSchedule?.trim() || '';
        updateParsedBells();
    };

    chrome.storage.local.get(['activeTeacher', 'profiles', 'globalBellSchedule'], res => {
        syncState(res);
        if (isScheduleView()) { injectStyles(); injectToggleUI(); runPipeline(); }
        else cleanupSchedule();
        startObserver();
    });

    chrome.storage.onChanged.addListener((changes, area) => {
        if (area === 'local' && location.href.includes('schedule') && (changes.profiles || changes.globalBellSchedule)) {
            chrome.storage.local.get(['activeTeacher', 'profiles', 'globalBellSchedule'], res => { syncState(res); updateTogglesUI(); runPipeline(); });
        }
    });

    function cleanupSchedule() {
        document.body.classList.remove('mshhlpr-zipping-active');
        ['mshhlpr-sch-css', 'mshhlpr-schedule-controls', 'mshhlpr-global-stat-tooltip'].forEach(id => document.getElementById(id)?.remove());
    }

    function computeAdaptiveCardLayout(days, totalActiveSlots) {
        const docTop = Math.max(120, Math.min(340, (days[0]?.getBoundingClientRect().top ?? 240) + window.scrollY));
        const footerH = Math.min(60, Math.round(document.querySelector('.x66rUPiWi5A-')?.getBoundingClientRect().height || 0));
        const availH = Math.max(320, window.innerHeight - docTop - footerH - 12);
        const cardGap = window.innerHeight < 760 ? 3 : CONFIG.CARD_GAP;
        const slots = Math.max(1, totalActiveSlots);
        const cardHeight = Math.max(CONFIG.MIN_CARD_HEIGHT, Math.min(CONFIG.MAX_CARD_HEIGHT, Math.floor((availH - cardGap * Math.max(0, slots - 1)) / slots)));
        const rs = document.documentElement.style;
        const pairs = [['--msh-card-h', `${cardHeight}px`], ['--msh-card-gap', `${cardGap}px`], ['--msh-grp-lines', String(cardHeight >= 60 ? 3 : 2)]];
        pairs.forEach(([k, v]) => { if (rs.getPropertyValue(k) !== v) rs.setProperty(k, v); });
        return { cardHeight, cardGap };
    }

    function startObserver() {
        mainObserver?.disconnect();
        const exec = () => {
            if (isTogglingWeekend) return;
            isProcessingDom = true;
            if (isScheduleView()) { injectStyles(); injectToggleUI(); runPipeline(); }
            else cleanupSchedule();
            requestAnimationFrame(() => requestAnimationFrame(() => { isProcessingDom = false; }));
        };
        mainObserver = new MutationObserver(() => {
            if (isProcessingDom || isTogglingWeekend) return;
            const isSch = isScheduleView();
            if ((isSch && !document.getElementById('mshhlpr-schedule-controls')) || (!isSch && (document.body.classList.contains('mshhlpr-zipping-active') || document.getElementById('mshhlpr-sch-css')))) {
                exec(); return;
            }
            clearTimeout(debounceTimer);
            debounceTimer = setTimeout(exec, 30);
        });
        mainObserver.observe(document.body, { childList: true, subtree: true });
        exec();
    }

    const getBellByNumber = num => BELL_BY_NUM.get(num) || PARSED_BELLS.find(b => b.num === num);

    function getLessonSlotIndex(timeText, fallbackIndex) {
        const startMins = timeToMins(timeText);
        if (startMins === null || !PARSED_BELLS.length) return fallbackIndex || 1;
        return PARSED_BELLS.reduce((best, b) => Math.abs(b.start - startMins) < Math.abs(best.start - startMins) ? b : best, PARSED_BELLS[0]).num;
    }

    function renderCabBadge(timeRow, cabText) {
        if (!timeRow || timeRow.querySelector(SELECTORS.cabinetMarker)) return;
        const cls = document.querySelector(`${SELECTORS.lesson} .HEbRoGG3le4LuAeo:not(.msh-injected-cab *)`)?.className || 'cTksrwhuCsYCcVfd kU0O9jo34U9_wBuB PvBZ8CQOMlocEX_A vD8EUWGQh0crxIHu RUVWygkjW7Yo9Xlj HEbRoGG3le4LuAeo';
        const cabDiv = document.createElement('div');
        cabDiv.className = 'uejslo_PZAjKN3xN msh-injected-cab';
        cabDiv.innerHTML = `<div class="cLGgUQsXXgqibjIv"><span class="${cls}">${cabText}</span></div>`;
        timeRow.appendChild(cabDiv);
    }

    function patchCardText(el, key, transform) {
        if (!el) return;
        const origKey = `mshOrig_${key}`, lastKey = `mshLast_${key}`;
        if (!el.dataset[origKey] || el.dataset[lastKey] !== el.textContent) el.dataset[origKey] = el.textContent;
        const next = transform(el.dataset[origKey]);
        if (next && el.textContent !== next) el.textContent = next;
        el.dataset[lastKey] = el.textContent;
    }

    function ensureCabinetRendered(cardElement, apiLesson) {
        if (!isCabinetEnabled || !apiLesson?._roomText) return;
        const timeRow = cardElement.querySelector(SELECTORS.cardInner)?.querySelector(SELECTORS.timeRow);
        if (timeRow && !timeRow.querySelector(SELECTORS.cabinetMarker)) renderCabBadge(timeRow, apiLesson._roomText);
    }

    async function checkAndSyncEmptyWeekends(days, weekData) {
        if (!STATE.zip) { lastWeekendSyncKey = null; return; }
        if (!weekData || isTogglingWeekend || !days.length || document.querySelector(SELECTORS.toggleContainer)) return;

        const syncKey = `${weekData.cacheKey}|ndo:${STATE.ndo}`;
        if (syncKey === lastWeekendSyncKey) return;

        const getDomWeekends = () => {
            const hdrs = Array.from(document.querySelectorAll(`${SELECTORS.summaryHeader} ${SELECTORS.header}`));
            return { domHasSat: hdrs.some(h => h.textContent.toLowerCase().includes('сб')), domHasSun: hdrs.some(h => h.textContent.toLowerCase().includes('вс')) };
        };

        const { domHasSat, domHasSun } = getDomWeekends();
        const activeLessons = STATE.ndo ? weekData.lessons.filter(l => !l._isNdo) : weekData.lessons;
        const hasSaturdayLessons = activeLessons.some(l => l._dayNum === 6);
        const hasSundayLessons = activeLessons.some(l => l._dayNum === 7);
        const domNeedsSync = (hasSaturdayLessons !== domHasSat) || (hasSundayLessons !== domHasSun);

        console.log('[МЭШ][scheduleZipper][API] Проверка выходных по данным API:', { hasSaturdayLessons, hasSundayLessons, domNeedsSync });
        if (!domNeedsSync) { lastWeekendSyncKey = syncKey; return; }

        const btn = document.querySelector(SELECTORS.settingsBtn);
        if (!btn) return;

        isTogglingWeekend = true;
        document.body.classList.add('mshhlpr-silent-settings-sync');
        try {
            btn.click();
            for (let i = 0; i < 40 && !document.querySelector(SELECTORS.toggleContainer); i++) await new Promise(r => setTimeout(r, 15));
            if (!document.querySelector(SELECTORS.toggleContainer)) return;

            const setToggle = (keyword, targetChecked) => {
                document.querySelectorAll(SELECTORS.toggleContainer).forEach(c => {
                    const txt = c.textContent.toLowerCase(), inp = c.querySelector('input');
                    if (txt.includes('кабинет') && inp) { isCabinetEnabled = inp.checked; sessionStorage.setItem('msh_cabinet_enabled', isCabinetEnabled); }
                    if (txt.includes(keyword) && inp && inp.checked !== targetChecked) {
                        inp.click();
                        if (inp.checked !== targetChecked) (inp.closest('label') || c).click();
                    }
                });
            };
            if (hasSaturdayLessons !== domHasSat) setToggle('суббот', hasSaturdayLessons);
            if (hasSundayLessons !== domHasSun) setToggle('воскрес', hasSundayLessons);

            await new Promise(r => setTimeout(r, 50));
            if (document.querySelector(SELECTORS.toggleContainer)) {
                (document.querySelector(SELECTORS.settingsBtn) || btn).click();
                await new Promise(r => setTimeout(r, 30));
                if (document.querySelector(SELECTORS.toggleContainer)) document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
            }

            await new Promise(r => setTimeout(r, 40));
            const after = getDomWeekends();
            if (after.domHasSat === hasSaturdayLessons && after.domHasSun === hasSundayLessons) lastWeekendSyncKey = syncKey;
        } finally {
            document.body.classList.remove('mshhlpr-silent-settings-sync');
            setTimeout(() => { isTogglingWeekend = false; runPipeline(); }, 150);
        }
    }

    function smartClick(el) {
        if (!el) return;
        const r = el.getBoundingClientRect();
        const opts = { bubbles: true, cancelable: true, view: window, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
        ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'].forEach(e => {
            try { el.dispatchEvent(new PointerEvent(e, opts)); } catch {}
            el.dispatchEvent(new MouseEvent(e, opts));
        });
        if (typeof el.click === 'function') el.click();
    }

    async function executeCardAction(lessonCard, triggerEl, buttonText) {
        if (triggerEl) triggerEl.style.opacity = '0.5';
        const target = lessonCard.querySelector(SELECTORS.cardInner) || lessonCard;
        const findBtn = () => Array.from(document.querySelectorAll('.base-Popper-root button, div[role="tooltip"] button, button')).find(b => b.textContent.trim().includes(buttonText));
        let btn = findBtn();
        if (!btn) {
            isActionClicking = true;
            smartClick(target);
            isActionClicking = false;
            for (let i = 0; i < 20 && !btn; i++) { await new Promise(r => setTimeout(r, 40)); btn = findBtn(); }
        }
        smartClick(btn);
        if (triggerEl) triggerEl.style.opacity = '1';
    }

    if (!window.__meshScheduleJournalBind) {
        const J_SEL = `${SELECTORS.group}, ${SELECTORS.btnMark}, button[data-test-id*="Book"], button[data-test-component*="Book"]`;
        const L_SEL = `${SELECTORS.btnHw}, button[data-test-id*="Home"], button[data-test-component*="Home"]`;

        document.addEventListener('mouseover', e => {
            if (!STATE.zip) return;
            const toJ = e.target.closest(J_SEL), toL = e.target.closest(L_SEL);
            if (toJ && !toJ.title) toJ.title = 'Перейти в журнал класса';
            if (toL && !toL.title) toL.title = 'Перейти к уроку и домашнему заданию';
        }, true);

        document.addEventListener('change', e => {
            const c = e.target.closest(SELECTORS.toggleContainer), inp = c?.querySelector('input');
            if (c?.textContent.toLowerCase().includes('кабинет') && inp) {
                isCabinetEnabled = inp.checked;
                sessionStorage.setItem('msh_cabinet_enabled', isCabinetEnabled);
                runPipeline();
            }
        }, true);

        document.addEventListener('click', e => {
            if (!STATE.zip || isActionClicking) return;
            const card = e.target.closest(SELECTORS.lesson);
            if (!card) return;
            const toJ = e.target.closest(J_SEL), toL = e.target.closest(L_SEL);
            if (toJ || toL) {
                e.preventDefault(); e.stopPropagation();
                executeCardAction(card, toJ || toL, toJ ? 'К журналу' : 'К уроку');
            }
        }, true);

        let resizeTimer = null;
        window.addEventListener('resize', () => {
            if (!STATE.zip || !isScheduleView()) return;
            clearTimeout(resizeTimer);
            resizeTimer = setTimeout(() => { if (!isProcessingDom && !isTogglingWeekend) runPipeline(); }, 120);
        }, { passive: true });

        window.__meshScheduleJournalBind = true;
    }

    function matchDomCardToApiLesson(cardEl, dayLessons, usedIds) {
        if (!dayLessons?.length) return null;
        const cardMins = timeToMins(cardEl.querySelector(CONFIG.SEL.time)?.textContent);
        const grpNorm = normName(cardEl.querySelector(CONFIG.SEL.group)?.textContent);
        let best = null, bestScore = -1;
        for (const l of dayLessons) {
            if (usedIds.has(l._uid)) continue;
            let score = 0;
            if (cardMins !== null && l._startMins !== null) {
                const diff = Math.abs(l._startMins - cardMins);
                if (diff <= 2) score += 100;
                else if (diff <= 10) score += 40;
                else continue;
            }
            if (grpNorm && (l._groupNorm === grpNorm || l._classNorm === grpNorm)) score += 60;
            else if (grpNorm && (l._groupNorm.includes(grpNorm) || grpNorm.includes(l._groupNorm) || (l._classNorm && grpNorm.includes(l._classNorm)))) score += 30;
            if (score > bestScore) { bestScore = score; best = l; }
        }
        if (best) usedIds.add(best._uid);
        return best;
    }

    function resolveLessonSlotNum(apiLesson, timeText, fallbackIdx, bellsData, dayNum) {
        const directOrd = +(apiLesson?.study_ordinal || apiLesson?.lesson_number || 0);
        if (directOrd > 0) return directOrd;
        if (apiLesson && bellsData?.byId && apiLesson._startMins !== null) {
            const dayMap = bellsData.byId.get(+apiLesson.bell_timetable_id);
            const dayBells = dayMap?.get(dayNum) || dayMap?.values().next().value || bellsData.parsedBells;
            if (dayBells?.length) {
                const bestBell = dayBells.reduce((best, b) => Math.abs(b.start - apiLesson._startMins) < Math.abs(best.start - apiLesson._startMins) ? b : best, dayBells[0]);
                if (bestBell && Math.abs(bestBell.start - apiLesson._startMins) <= 18) return bestBell.num;
            }
        }
        return getLessonSlotIndex(timeText, fallbackIdx);
    }

    function runPipeline() {
        isCabinetEnabled = readCabinetEnabled();
        const days = Array.from(document.querySelectorAll(SELECTORS.day));
        if (!days.length) return;

        const weekRange = getOpenWeekRange();
        const weekData = weekDataByRange.get(`${weekRange.from}_${weekRange.to}`) || null;
        if (!weekData) ensureWeekDataLoaded(weekRange);

        if (weekData?.bellsData?.parsedBells?.length) {
            updateParsedBells(weekData.bellsData.parsedBells);
        } else if (weekData && lastFallbackBellsLogKey !== weekData.cacheKey) {
            lastFallbackBellsLogKey = weekData.cacheKey;
            console.log('[МЭШ][scheduleZipper][FALLBACK] Звонки из API недоступны, используется резервная сетка звонков:', { source: 'Default', parsedBells: PARSED_BELLS });
        }

        if (STATE.zip && weekData) checkAndSyncEmptyWeekends(days, weekData);
        document.body.classList.toggle('mshhlpr-zipping-active', STATE.zip);
        document.querySelectorAll(SELECTORS.elasticWindow).forEach(el => el.remove());
        if (!isCabinetEnabled) document.querySelectorAll('.msh-injected-cab').forEach(el => el.remove());

        const dayCardGroups = new Map(), allWeekCards = [], cardApiMap = new Map(), usedApiIds = new Set();
        const dayHeaders = Array.from(document.querySelectorAll(`${SELECTORS.summaryHeader} ${SELECTORS.header}`));
        let maxLessonBottom = 0;

        days.forEach((day, dayIdx) => {
            const hdrText = (dayHeaders[dayIdx]?.querySelector(SELECTORS.dayNameLabel)?.textContent || dayHeaders[dayIdx]?.textContent || '').toLowerCase();
            const dayNum = DAY_ABBR_TO_NUM[Object.keys(DAY_ABBR_TO_NUM).find(a => hdrText.includes(a))] || (dayIdx + 1);
            const dayApiLessons = weekData ? weekData.lessons.filter(l => l._dayNum === dayNum) : [];

            day.querySelectorAll(CONFIG.SEL.lesson).forEach((l, lIdx) => {
                const wrapper = l.closest('div[style*="position: absolute"]') || l;
                if (!wrapper.dataset.meshOrigWidth) {
                    wrapper.dataset.meshOrigWidth = wrapper.style.width || '100%';
                    wrapper.dataset.meshOrigLeft = wrapper.style.left || '0%';
                    wrapper.dataset.meshOrigTop = wrapper.style.top || '0px';
                    wrapper.dataset.meshOrigHeight = wrapper.style.height || `${CONFIG.CARD_HEIGHT}px`;
                }
                maxLessonBottom = Math.max(maxLessonBottom, (parseFloat(wrapper.dataset.meshOrigTop) || 0) + (parseFloat(wrapper.dataset.meshOrigHeight) || 104));

                const apiLesson = matchDomCardToApiLesson(l, dayApiLessons, usedApiIds);
                if (apiLesson) cardApiMap.set(l, apiLesson);

                const grpEl = l.querySelector(CONFIG.SEL.group), mrkBadge = l.querySelector(CONFIG.SEL.btnMark), hwBadge = l.querySelector(CONFIG.SEL.btnHw);
                const isNdo = apiLesson ? apiLesson._isNdo : CONFIG.NDO_KEYWORDS.some(kw => (grpEl?.textContent.toLowerCase() || '').includes(kw));
                const timeText = l.querySelector(CONFIG.SEL.time)?.textContent.trim() || '';
                const slotNum = resolveLessonSlotNum(apiLesson, timeText, lIdx + 1, weekData?.bellsData, dayNum);

                if (grpEl) grpEl.title = STATE.zip ? 'Перейти в журнал класса' : '';
                if (mrkBadge) mrkBadge.title = STATE.zip ? 'Перейти в журнал класса' : '';
                if (hwBadge) hwBadge.title = STATE.zip ? 'Перейти к уроку и домашнему заданию' : '';

                const card = { dayEl: day, dayIdx, el: l, wrapper, apiLesson, isNdo, slotNum, topVal: parseFloat(wrapper.dataset.meshOrigTop) || 0 };
                allWeekCards.push(card);
                if (!dayCardGroups.has(dayIdx)) dayCardGroups.set(dayIdx, []);
                dayCardGroups.get(dayIdx).push(card);
            });
        });

        const uncompressedHeight = Math.max(1200, maxLessonBottom + 60);
        const visibleSlots = allWeekCards.filter(c => !(c.isNdo && STATE.ndo)).map(c => c.slotNum);
        const minSlot = visibleSlots.length ? Math.min(...visibleSlots) : 1;
        const maxSlot = visibleSlots.length ? Math.max(...visibleSlots) : 7;
        const totalActiveSlots = Math.max(1, maxSlot - minSlot + 1);
        const { cardHeight, cardGap } = computeAdaptiveCardLayout(days, totalActiveSlots);
        const slotPitch = cardHeight + cardGap;

        days.forEach((day, dayIdx) => {
            const dayCards = dayCardGroups.get(dayIdx) || [];
            day.style.height = STATE.zip ? `${totalActiveSlots * slotPitch}px` : `${uncompressedHeight}px`;

            const slotMap = new Map();
            dayCards.forEach(c => {
                const k = STATE.zip ? c.slotNum : `top_${Math.round(c.topVal / 25) * 25}`;
                if (!slotMap.has(k)) slotMap.set(k, []);
                slotMap.get(k).push(c);
            });

            slotMap.forEach(slotCards => {
                const visibleInSlot = slotCards.filter(c => !(c.isNdo && STATE.ndo));
                slotCards.forEach(c => { if (c.isNdo && STATE.ndo) c.wrapper.style.display = 'none'; });

                const count = visibleInSlot.length;
                visibleInSlot.forEach((c, idx) => {
                    const isSplit = Boolean(STATE.zip && count > 1);
                    c.wrapper.style.display = '';
                    c.el.classList.toggle('mshhlpr-split-card', isSplit);

                    patchCardText(c.el.querySelector('.HEbRoGG3le4LuAeo:not(.msh-injected-cab *)'), 'cab', orig => STATE.zip ? orig.replace(/^(каб\.?|кабинет)\s*/i, '').trim() : orig);
                    patchCardText(c.el.querySelector(CONFIG.SEL.time), 'time', orig => (STATE.zip && c.slotNum) ? (/^\s*\d+\.\s*/.test(orig) ? orig.replace(/^\s*\d+\.\s*/, `${c.slotNum}. `) : `${c.slotNum}. ${orig.trim()}`) : orig);
                    patchCardText(c.el.querySelector(CONFIG.SEL.group), 'grp', orig => isSplit ? orig.replace(/Информатика/gi, 'Информ.') : orig);

                    if (count === 1) {
                        c.wrapper.style.width = '100%'; c.wrapper.style.left = '0%';
                        if (STATE.zip && isCabinetEnabled) ensureCabinetRendered(c.el, c.apiLesson);
                        else c.el.querySelector('.msh-injected-cab')?.remove();
                    } else {
                        const w = 100 / count;
                        c.wrapper.style.width = `${w}%`; c.wrapper.style.left = `${idx * w}%`;
                        c.el.querySelector('.msh-injected-cab')?.remove();
                    }

                    if (STATE.zip) {
                        c.wrapper.style.top = `${(c.slotNum - minSlot) * slotPitch}px`;
                        c.wrapper.style.height = `${cardHeight}px`;
                    } else {
                        c.wrapper.style.top = c.wrapper.dataset.meshOrigTop;
                        c.wrapper.style.height = c.wrapper.dataset.meshOrigHeight;
                        c.wrapper.style.width = c.wrapper.dataset.meshOrigWidth || '100%';
                        if (c.wrapper.dataset.meshOrigLeft) c.wrapper.style.left = c.wrapper.dataset.meshOrigLeft;
                    }
                });
            });

            if (STATE.zip) {
                const vis = dayCards.filter(c => !(c.isNdo && STATE.ndo));
                if (vis.length) {
                    const dayMax = Math.max(...vis.map(c => c.slotNum));
                    for (let s = minSlot; s < dayMax; s++) {
                        const sc = slotMap.get(s);
                        if (!sc || sc.every(c => c.isNdo && STATE.ndo)) {
                            const win = document.createElement('div');
                            win.className = 'mshhlpr-elastic-window';
                            win.style.top = `${(s - minSlot) * slotPitch}px`;
                            win.style.height = `${cardHeight}px`;
                            const bell = getBellByNumber(s);
                            win.setAttribute('data-window-label', bell ? `${s} УРОК (${bell.orig})` : `ОКНО (${s} УРОК)`);
                            day.appendChild(win);
                        }
                    }
                }
            }
        });

        updateRuler(STATE.zip ? minSlot : null, STATE.zip ? maxSlot : null, slotPitch, uncompressedHeight, cardHeight);
        generateScheduleStats(days, cardApiMap, weekData);
    }

    function updateRuler(minSlot, maxSlot, slotPitch, uncompressedHeight, cardHeight = CONFIG.CARD_HEIGHT) {
        const ruler = document.querySelector(SELECTORS.ruler);
        if (!ruler) return;
        let container = ruler.querySelector(SELECTORS.customRuler);
        if (!STATE.zip || minSlot === null) {
            ruler.classList.remove('mshhlpr-custom-ruler-active');
            container?.remove();
            ruler.style.height = `${uncompressedHeight || 1200}px`;
            return;
        }
        ruler.classList.add('mshhlpr-custom-ruler-active');
        ruler.style.height = `${(maxSlot - minSlot + 1) * slotPitch}px`;
        if (!container) { container = document.createElement('div'); container.id = 'mshhlpr-custom-ruler-container'; ruler.appendChild(container); }

        let html = '';
        for (let s = minSlot; s <= maxSlot; s++) {
            const bell = getBellByNumber(s), parts = bell?.orig?.split('-') || [];
            const timeHtml = parts.length === 2 ? `<span>${parts[0]}</span><span>-</span><span>${parts[1]}</span>` : `<span>${bell?.orig || `${s} ур.`}</span>`;
            html += `<div class="mshhlpr-ruler-slot" style="top:${(s - minSlot) * slotPitch}px;height:${cardHeight}px;"><span class="mshhlpr-ruler-num">${s}</span><div class="mshhlpr-ruler-time">${timeHtml}</div></div>`;
        }
        container.innerHTML = html;
    }

    function generateScheduleStats(days, cardApiMap, weekData) {
        const dayHeaders = document.querySelectorAll(`${SELECTORS.summaryHeader} ${SELECTORS.header}`);
        let weekMissingKtp = 0, weekMissingHw = 0, weekMissingMarks = 0;

        days.forEach((day, dayIdx) => {
            const hdr = dayHeaders[dayIdx] || day.querySelector(SELECTORS.header);
            if (!hdr) return;
            hdr.querySelectorAll(SELECTORS.dayStatsInline).forEach(el => el.remove());

            let totalLessons = 0;
            const missingHw = [], missingMarks = [], missingTopic = [];

            day.querySelectorAll(SELECTORS.lesson).forEach(l => {
                const isHidden = (l.closest('div[style*="position: absolute"]') || l).style.display === 'none';
                if (!l.querySelector(SELECTORS.btnHw) && !l.querySelector(SELECTORS.btnMark)) return;
                if (!isHidden) totalLessons++;

                const apiLesson = cardApiMap?.get(l), grpEl = l.querySelector(SELECTORS.group);
                const grp = grpEl?.dataset.mshOrig_grp?.trim() || grpEl?.textContent.trim() || apiLesson?.group_name || 'Урок';

                if (weekData && apiLesson) {
                    const topicName = String(apiLesson.lesson_name || apiLesson.lesson?.name || '').trim();
                    if (!(topicName || apiLesson.lesson_id || apiLesson.topic_id)) missingTopic.push(grp);

                    const hw = weekData.hwPresenceMap.get(+apiLesson.id);
                    if (hw && (hw.is_end_prev_lesson === true || isLessonPast(apiLesson, apiLesson._dateIso)) && hw.is_homework_exist === false && hw.is_homework_absences === false) missingHw.push(grp);

                    const mk = weekData.marksPresenceMap.get(+apiLesson.id);
                    if (mk && (mk.is_last_lesson === true || isLessonPast(apiLesson, apiLesson._dateIso)) && mk.is_marks_exist === false) missingMarks.push(grp);
                }
            });

            weekMissingKtp += missingTopic.length; weekMissingHw += missingHw.length; weekMissingMarks += missingMarks.length;
            const pill = (lbl, arr) => arr.length ? `<div class="mshhlpr-stat-pill msh-stat-err" data-msh-tip="${encodeURIComponent(`<strong>Не заполнено (${lbl}):</strong><br>${arr.join('<br>')}`)}">${lbl}: ${arr.length}</div>` : '';
            const box = document.createElement('div');
            box.className = SELECTORS.dayStatsInline.slice(1);
            box.innerHTML = `<div class="mshhlpr-total-column"><span class="${SELECTORS.totalMini.slice(1)}">${totalLessons} ур.</span></div><div class="${SELECTORS.statStack.slice(1)}">${pill('КТП', missingTopic)}${pill('ДЗ', missingHw)}${pill('Оценки', missingMarks)}</div>`;

            const dateSpan = hdr.querySelector(SELECTORS.dateLabel) || hdr.firstElementChild;
            const dayNameSpan = hdr.querySelector(SELECTORS.dayNameLabel) || hdr.lastElementChild;
            if (dateSpan?.nextSibling) hdr.insertBefore(box, dateSpan.nextSibling);
            else if (dayNameSpan) hdr.insertBefore(box, dayNameSpan);
            else hdr.appendChild(box);
        });

        initGlobalTooltip();
        if (weekData) {
            const sig = `${weekData.cacheKey}|${STATE.ndo}|${weekMissingKtp}|${weekMissingHw}|${weekMissingMarks}`;
            if (sig !== lastStatsLogSig) {
                lastStatsLogSig = sig;
                console.log('[МЭШ][scheduleZipper][API] Сводная статистика недели (КТП / ДЗ / Оценки):', { missingKtp: weekMissingKtp, missingHw: weekMissingHw, missingMarks: weekMissingMarks });
            }
        }
    }

    function initGlobalTooltip() {
        if (!document.getElementById('mshhlpr-global-stat-tooltip')) {
            const tip = document.createElement('div');
            tip.id = 'mshhlpr-global-stat-tooltip';
            document.body.appendChild(tip);
        }
        if (window.__mshStatTipInited) return;
        window.__mshStatTipInited = true;

        const hideTip = () => { const t = document.getElementById('mshhlpr-global-stat-tooltip'); if (t) { t.style.opacity = '0'; t.style.display = 'none'; } };
        document.addEventListener('mouseover', e => {
            const pill = e.target.closest(SELECTORS.statPill), tip = document.getElementById('mshhlpr-global-stat-tooltip');
            if (!tip) return;
            if (!pill?.dataset.mshTip) return hideTip();
            tip.innerHTML = decodeURIComponent(pill.dataset.mshTip);
            tip.style.display = 'block';
            const r = pill.getBoundingClientRect(), tr = tip.getBoundingClientRect();
            tip.style.left = `${Math.max(10, Math.min(window.innerWidth - tr.width - 10, r.left + r.width / 2 - tr.width / 2))}px`;
            tip.style.top = `${r.bottom + 6}px`;
            tip.style.opacity = '1';
        });
        window.addEventListener('scroll', hideTip, { passive: true });
    }

    const saveState = () => chrome.storage.local.get(['activeTeacher', 'profiles'], res => {
        const key = (typeof getMeshActiveTeacher === 'function' ? getMeshActiveTeacher(res) : res.activeTeacher) || ACTIVE_TEACHER || 'default';
        ACTIVE_TEACHER = key;
        const p = res.profiles || {};
        p[key] = { ...(p[key] || {}), zipScheduleEnabled: STATE.zip, ndoHidden: STATE.ndo };
        chrome.storage.local.set({ profiles: p }, runPipeline);
    });

    const updateTogglesUI = () => {
        const z = document.querySelector(SELECTORS.zipToggle), n = document.querySelector(SELECTORS.ndoToggle);
        if (z) z.checked = STATE.zip;
        if (n) n.checked = STATE.ndo;
    };

    function injectToggleUI() {
        if (!isScheduleView()) { document.getElementById('mshhlpr-schedule-controls')?.remove(); return; }
        const aside = document.querySelector(SELECTORS.scheduleAside) || document.querySelector('aside:has(button[data-test-id="scheduleHeaderSettingsView"]), aside:has(button[data-test-component="scheduleHeaderSettingsView"])');
        if (!aside || aside.closest('[role="dialog"], [class*="Drawer"], [class*="Modal"]')) return;

        let controls = document.querySelector(SELECTORS.scheduleControls);
        const printBtn = document.querySelector(SELECTORS.printButton);
        if (!controls) {
            const tgl = (id, txt, chk) => `<label class="mshhlpr-universal-toggle-btn mshhlpr-compact-toggle"><span class="mshhlpr-universal-toggle-text">${txt}</span><div class="mshhlpr-ios-switch mshhlpr-compact-switch"><input type="checkbox" id="${id}" ${chk ? 'checked' : ''}><span class="mshhlpr-ios-slider"></span></div></label>`;
            controls = document.createElement('div');
            controls.id = 'mshhlpr-schedule-controls';
            controls.style.cssText = 'display: inline-flex; align-items: center; gap: 6px; margin-right: 8px; flex-wrap: nowrap;';
            controls.innerHTML = `${tgl('mesh-zip-tgl', 'Сжать', STATE.zip)}${tgl('mesh-ndo-tgl', 'Скрыть НДО', STATE.ndo)}`;
            printBtn?.parentElement === aside ? printBtn.after(controls) : aside.prepend(controls);
            document.querySelector(SELECTORS.zipToggle)?.addEventListener('change', e => { STATE.zip = e.target.checked; saveState(); });
            document.querySelector(SELECTORS.ndoToggle)?.addEventListener('change', e => { STATE.ndo = e.target.checked; saveState(); });
        } else if (printBtn?.parentElement === aside && printBtn.nextElementSibling !== controls) {
            printBtn.after(controls);
        }
    }

    function injectStyles() {
        if (document.querySelector(SELECTORS.scheduleCss)) return;
        const css = document.createElement('style');
        css.id = 'mshhlpr-sch-css';
        css.textContent = `
            body.mshhlpr-zipping-active .gmgpfJZQ6kQRTNu3.FQA0Tn0nJ60jgXH2.IGaLyUK9WcwsIb3I { padding-top:4px!important; padding-bottom:4px!important; min-height:0!important; }
            body.mshhlpr-zipping-active .x66rUPiWi5A- { min-height:0!important; }
            body.mshhlpr-zipping-active .x66rUPiWi5A- > .MBJDkIy5r8w- { padding-top:4px!important; padding-bottom:4px!important; min-height:0!important; }
            body.mshhlpr-zipping-active .x66rUPiWi5A- .fAuSZMwvutg- { gap:4px!important; min-height:0!important; }
            body.mshhlpr-zipping-active .x66rUPiWi5A- img, body.mshhlpr-zipping-active .x66rUPiWi5A- svg { max-height:22px!important; width:auto!important; }
            aside.rUlQ9EWlNWIMbbZh.Et14spNe2tEZiyY3 { height:auto!important; min-height:0!important; padding:2px 10px!important; display:flex!important; align-items:center!important; gap:4px!important; }
            .wwzPs6NXE0deYHCZ { display:flex!important; justify-content:space-between!important; align-items:center!important; width:100%!important; }
            body.mshhlpr-zipping-active .Yqc7KGCueoAVFI1x, body.mshhlpr-zipping-active .cdISCvPwy4Q2oujR > span:nth-child(2) { display:none!important; }
            body.mshhlpr-zipping-active .cdISCvPwy4Q2oujR > span:first-child, body.mshhlpr-zipping-active .As5rq3Q894A706VT { cursor:pointer!important; color:#2e7d32!important; text-decoration:underline!important; text-underline-offset:2px!important; display:-webkit-box!important; -webkit-box-orient:vertical!important; -webkit-line-clamp:var(--msh-grp-lines,3)!important; white-space:normal!important; word-break:break-word!important; overflow:hidden!important; text-overflow:ellipsis!important; line-height:1.15!important; transition:opacity .15s ease,color .15s ease!important; }
            body.mshhlpr-zipping-active .cdISCvPwy4Q2oujR > span:first-child:hover, body.mshhlpr-zipping-active .As5rq3Q894A706VT:hover { color:#1b5e20!important; opacity:.8!important; }
            body.mshhlpr-zipping-active .m0Kra9tNIDzJFtd8 { height:var(--msh-card-h,64px)!important; min-height:0!important; overflow:hidden!important; display:flex!important; flex-direction:column!important; justify-content:space-between!important; box-sizing:border-box!important; }
            body.mshhlpr-zipping-active .e6ESIWCvYHQH3lOg .uC3e5qblYu02NWJi:not([data-test-id*="Home-badgeStatus"]):not([data-test-component*="Home-badgeStatus"]):not([data-test-id*="Book-badgeStatus"]):not([data-test-component*="Book-badgeStatus"]), body.mshhlpr-zipping-active .e6ESIWCvYHQH3lOg .PjxGdSxiI5hJpvT7, body.mshhlpr-zipping-active .e6ESIWCvYHQH3lOg .ygUg2qajt40OLf7a { display:none!important; }
            body.mshhlpr-zipping-active .pDJU5Cu_sDENK5EK, body.mshhlpr-zipping-active .cdISCvPwy4Q2oujR { min-height:0!important; overflow:hidden!important; }
            @media (max-height:760px) { body.mshhlpr-zipping-active .wwzPs6NXE0deYHCZ { padding-top:2px!important; } }
            body.mshhlpr-zipping-active .mshhlpr-split-card .m0Kra9tNIDzJFtd8 { padding:3px 4px!important; }
            body.mshhlpr-zipping-active .mshhlpr-split-card .pDJU5Cu_sDENK5EK { gap:2px!important; align-items:center!important; }
            body.mshhlpr-zipping-active .mshhlpr-split-card .cdISCvPwy4Q2oujR, body.mshhlpr-zipping-active .mshhlpr-split-card .cdISCvPwy4Q2oujR > span:first-child, body.mshhlpr-zipping-active .mshhlpr-split-card .As5rq3Q894A706VT { flex:1 1 auto!important; min-width:0!important; font-size:10.5px!important; line-height:1.1!important; margin-right:0!important; -webkit-line-clamp:3!important; word-break:break-word!important; overflow-wrap:anywhere!important; hyphens:auto!important; }
            body.mshhlpr-zipping-active .mshhlpr-split-card .w9lnPyvYHEUcao_m, body.mshhlpr-zipping-active .mshhlpr-split-card .Dh7Uf2tEIL4n3NdL { gap:0!important; flex-shrink:0!important; margin-left:auto!important; }
            body.mshhlpr-zipping-active .mshhlpr-split-card .wwzPs6NXE0deYHCZ .f98PG7hpc0sIR_eP span { font-size:10px!important; white-space:nowrap!important; }
            body.mshhlpr-zipping-active .mshhlpr-split-card .wwzPs6NXE0deYHCZ .HEbRoGG3le4LuAeo, body.mshhlpr-zipping-active .mshhlpr-split-card .wwzPs6NXE0deYHCZ .uejslo_PZAjKN3xN { transform:scale(0.82)!important; transform-origin:right center!important; flex-shrink:0!important; }
            body.mshhlpr-zipping-active .L1Nsyp1sHwxsskJt { display:none!important; }
            body.mshhlpr-zipping-active .nkAfYFPTIKgFNq2L { transition:height .2s ease!important; }
            body.mshhlpr-zipping-active .nkAfYFPTIKgFNq2L > div[style*="position: absolute"] { transition:top .2s ease,width .2s ease,left .2s ease!important; }
            body.mshhlpr-zipping-active:has(.nkAfYFPTIKgFNq2L) div[role="tooltip"].base-Popper-root:not(:has(input)):not(:has([data-test-id*="iconButtonInPopover"])):not(:has([data-test-component*="iconButtonInPopover"])) { opacity:0!important; pointer-events:none!important; position:absolute!important; z-index:-9999!important; }
            button[data-test-id="scheduleHeaderSettingsView"], button[data-test-id="scheduleHeaderExportExcel"], button[data-test-component="scheduleHeaderSettingsView"], button[data-test-component="scheduleHeaderExportExcel"] { position:relative!important; z-index:100!important; pointer-events:auto!important; cursor:pointer!important; }
            div.base-Popper-root:has(input), div.base-Popper-root:has([data-test-id*="iconButtonInPopover"]), div.base-Popper-root:has([data-test-component*="iconButtonInPopover"]) { opacity:1!important; pointer-events:auto!important; z-index:999999!important; }
            body.mshhlpr-silent-settings-sync div.base-Popper-root:has(input) { opacity:0!important; pointer-events:none!important; transition:none!important; }
            body.mshhlpr-zipping-active [data-test-id*="Home-badgeStatus"], body.mshhlpr-zipping-active [data-test-id*="Book-badgeStatus"], body.mshhlpr-zipping-active [data-test-component*="Home-badgeStatus"], body.mshhlpr-zipping-active [data-test-component*="Book-badgeStatus"] { cursor:pointer!important; transition:transform .15s ease,opacity .15s ease!important; border-radius:4px!important; }
            body.mshhlpr-zipping-active [data-test-id*="Home-badgeStatus"]:hover, body.mshhlpr-zipping-active [data-test-id*="Book-badgeStatus"]:hover, body.mshhlpr-zipping-active [data-test-component*="Home-badgeStatus"]:hover, body.mshhlpr-zipping-active [data-test-component*="Book-badgeStatus"]:hover { transform:scale(1.18)!important; opacity:.85!important; }
            .kDceJpxARRwfSjiN.mshhlpr-custom-ruler-active { position:relative!important; overflow:hidden!important; transition:height .2s ease!important; }
            .kDceJpxARRwfSjiN.mshhlpr-custom-ruler-active > .LO5wubRYAFsh8TAK { visibility:hidden!important; }
            #mshhlpr-custom-ruler-container { position:absolute!important; inset:0!important; visibility:visible!important; }
            .mshhlpr-ruler-slot { position:absolute!important; left:0!important; right:0!important; display:flex!important; flex-direction:column!important; align-items:center!important; justify-content:center!important; border-bottom:1px dashed rgba(0,0,0,.08)!important; box-sizing:border-box!important; }
            .mshhlpr-ruler-num { font-weight:800!important; font-size:clamp(11px,1.5vh,14px)!important; color:#2e7d32!important; line-height:1!important; }
            .mshhlpr-ruler-time { font-size:clamp(8px,1.05vh,9.5px)!important; color:#666!important; margin-top:2px!important; display:flex!important; flex-direction:column!important; align-items:center!important; justify-content:center!important; line-height:1!important; text-align:center!important; }
            .mshhlpr-elastic-window { position:absolute!important; left:2px!important; right:2px!important; width:calc(100% - 4px)!important; background:rgba(0,0,0,.02)!important; border:1px dashed rgba(0,0,0,.15)!important; border-radius:8px!important; box-sizing:border-box!important; display:flex!important; align-items:center!important; justify-content:center!important; pointer-events:none!important; }
            .mshhlpr-elastic-window::after { content:attr(data-window-label); font-size:clamp(9.5px,1.25vh,12px); font-weight:700; color:rgba(0,0,0,.35); text-transform:uppercase; letter-spacing:.5px; }
            .BGhWmbpXf3A9L1IQ { overflow:visible!important; position:relative!important; z-index:50!important; }
            .QN6g3q4k70_f36be { display:flex!important; align-items:center!important; gap:2px!important; overflow:visible!important; position:relative!important; min-width:0!important; flex-wrap:nowrap!important; }
            .mshhlpr-day-stats-inline { display:grid!important; grid-template-columns:auto minmax(0,1fr)!important; align-items:center!important; gap:2px!important; font-size:10px!important; font-weight:700!important; line-height:1!important; user-select:none!important; margin:0 auto!important; min-width:0!important; max-width:100%!important; flex-shrink:1!important; }
            .mshhlpr-total-column { display:flex!important; align-items:center!important; justify-content:center!important; min-width:0!important; line-height:1!important; }
            .mshhlpr-total-mini { color:#2e7d32!important; font-size:clamp(9px,.8vw,11px)!important; font-weight:800!important; white-space:nowrap!important; line-height:1!important; transform:scaleY(.96)!important; }
            .mshhlpr-stat-stack { display:flex!important; flex-direction:column!important; align-items:flex-start!important; gap:0!important; min-width:0!important; max-width:100%!important; line-height:1!important; }
            .mshhlpr-stat-pill { padding:0 3px!important; border-radius:3px!important; font-size:clamp(7px,.7vw,9px)!important; white-space:nowrap!important; display:inline-flex!important; align-items:center!important; background:#ffebee!important; color:#c62828!important; border:1px dashed #e53935!important; cursor:help!important; width:fit-content!important; max-width:100%!important; overflow:hidden!important; text-overflow:ellipsis!important; box-sizing:border-box!important; flex-shrink:1!important; line-height:1!important; min-height:0!important; transform:scaleY(.9)!important; }
            #mshhlpr-global-stat-tooltip { display:none; opacity:0; position:fixed!important; z-index:9999999999!important; background:#222!important; color:#fff!important; border-radius:6px!important; box-shadow:0 8px 24px rgba(0,0,0,.5)!important; font-size:11px!important; font-weight:400!important; line-height:1.4!important; padding:8px 12px!important; pointer-events:none!important; width:max-content!important; max-width:250px!important; transition:opacity .15s ease!important; font-family:inherit!important; }
            .mshhlpr-stat-tooltip::after { content:""!important; position:absolute!important; bottom:100%!important; left:50%!important; margin-left:-5px!important; border:5px solid transparent!important; border-bottom-color:#222!important; }
            .mshhlpr-stat-pill:hover .mshhlpr-stat-tooltip { visibility:visible!important; opacity:1!important; }
        `;
        document.head.appendChild(css);
    }
};

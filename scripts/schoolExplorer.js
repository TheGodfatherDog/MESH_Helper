// scripts/schoolExplorer.js
/**
 * Модуль «Школьный обзор» (School Explorer) для раздела «Мои классы» (/teacher/study-process/journal/my).
 * Объединяет 4 инструмента в верхней панели:
 *  1. 👥 Поиск и экспорт своих учеников (локальный кэш, отчет изменений контингента, выгрузка в Excel)
 *  2. 🏫 Данные всех учеников школы (дозированная подгрузка классов по запросу через split_chat)
 *  3. 📅 Расписание учителей школы (просмотр и печать сетки расписания любого учителя)
 *  4. 📅 Расписание классов школы (просмотр и печать сетки расписания любого класса)
 */

window.initSchoolExplorer = function () {
    const getApiBase = () => (typeof getMeshApiBase === "function" ? getMeshApiBase() : (window.getMeshApiBase ? window.getMeshApiBase() : window.location.origin));
    const TARGET_PATH = '/teacher/study-process/journal/my';
    const NDO_KEYS = ['ндо', 'на дому', 'индив'];
    const DAYS_RU = ["", "Понедельник", "Вторник", "Среда", "Четверг", "Пятница", "Суббота", "Воскресенье"];
    const DEFAULT_BELLS = window.MESH_DEFAULT_BELLS || `1 урок 08:30-09:10\n2 урок 09:20-10:00\n3 урок 10:10-10:50\n4 урок 11:05-11:45\n5 урок 12:00-12:40\n6 урок 13:00-13:40\n7 урок 14:00-14:40\n8 урок 14:55-15:35\n9 урок 15:50-16:30\n10 урок 16:40-17:20\n11 урок 17:30-18:10\n12 урок 18:20-19:00`;
    const PE_GROUPS = { 1: 'Основная (1)', 2: 'Подгот. (2)', 3: 'Спец. А (3)', 4: 'Спец. Б (4)' };
    const BADGE_STYLE = 'background:rgba(255,255,255,0.22);color:#fff;border:none;padding:4px 10px;font-size:12px;';

    const BTN_IDS = {
        ownPupils: 'mesh-export-pupils-btn',
        allPupils: 'mesh-all-pupils-btn',
        teachersSch: 'mesh-check-schedule-teachers-btn',
        classesSch: 'mesh-check-schedule-classes-btn',
        marksAnalytics: 'mesh-marks-analytics-btn'
    };

    // =========================================================================
    // 1. ОБЩИЕ УТИЛИТЫ, ШАБЛОНЫ И СОСТОЯНИЕ (RAM-КЭШ)
    // =========================================================================
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    const pad = n => String(n).padStart(2, '0');
    const fmtDate = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    const fmtRu = d => `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()}`;
    const timeToM = s => { if (!s) return null; const [h, m] = s.replace('.', ':').split(':').map(Number); return isNaN(h) || isNaN(m) ? null : h * 60 + m; };
    const getClassParallelNum = name => {
        if (!name) return null;
        const m = String(name).trim().match(/^\d+/);
        return m ? parseInt(m[0], 10) : null;
    };
    const extractSubgroupLabel = rawName => {
        if (!rawName) return '';
        const s = String(rawName).trim();
        const mParen = s.match(/\(([^)]+)\)/);
        if (mParen && /\d|групп|гр\b|подгруп|дев|мал|труд/i.test(mParen[1])) {
            return mParen[1].trim();
        }
        const parts = s.split('/');
        if (parts.length > 1) {
            const last = parts[parts.length - 1].trim();
            if (/\d|групп|гр\b|подгруп|дев|мал/i.test(last)) {
                return last;
            }
        }
        const mGrp = s.match(/\b(\d+)\s*[-_.]?\s*(?:подгрупп[а-я]*|групп[а-я]*|гр\.?)\b/i) 
                  || s.match(/\b(?:подгрупп[а-я]*|групп[а-я]*|гр\.?)\s*[-_.]?\s*(\d+)\b/i);
        if (mGrp) return `${mGrp[1]} группа`;
        if (/мальчик/i.test(s)) return 'мальчики';
        if (/девочк/i.test(s)) return 'девочки';
        return '';
    };

    const toggleVis = (el, show) => {
        if (!el) return;
        el.classList.toggle('mshhlpr-hidden', !show);
        el.style.setProperty('display', show ? 'inline-flex' : 'none', 'important');
    };

    const parseDateObj = raw => {
        if (!raw) return new Date();
        if (Array.isArray(raw) && raw.length >= 3) return new Date(raw[0], raw[1] - 1, raw[2]);
        if (typeof raw === 'string') {
            const p = raw.split(/[-,\/]/).map(Number);
            if (p.length === 3 && p[0] > 1900) return new Date(p[0], p[1] - 1, p[2]);
        }
        return new Date(raw);
    };

    const getWeekRange = (baseDate = new Date(), offsetWeeks = 0) => {
        const d = new Date(baseDate);
        if (offsetWeeks) d.setDate(d.getDate() + offsetWeeks * 7);
        const mon = new Date(d); mon.setDate(d.getDate() - ((d.getDay() || 7) - 1));
        const sun = new Date(mon); sun.setDate(mon.getDate() + 6);
        return { from: fmtDate(mon), to: fmtDate(sun), label: `${fmtRu(mon)} — ${fmtRu(sun)}` };
    };

    function resolveCurrentAid(fallbackAid) {
        if (fallbackAid) return String(fallbackAid);
        const paramAid = new URLSearchParams(location.search).get('academic_year_id');
        if (paramAid) return String(paramAid);
        try {
            const res = performance.getEntriesByType('resource');
            for (let i = res.length - 1; i >= 0; i--) {
                const m = res[i].name.match(/[?&]academic_year_id=(\d+)/);
                if (m) return String(m[1]);
            }
        } catch {}
        return "14";
    }

    const state = {
        token: null, profileId: "", schoolId: null, aid: "14",
        teachers: [], classes: [], rooms: [], buildings: [], parsedBells: [],
        bldMap: new Map(), teacherMap: new Map(), roomMap: new Map(), roomBldMap: new Map(),
        groupCache: new Map(), myGroupIds: new Set(),
        selectedWeek: null, calMonth: new Date(),
        isCatalogLoaded: false, isCatalogLoading: false,
        marksCache: new Map(),
        periodsScheduleCache: new Map()
    };

    let activeAbort = null;

    /** Создает каркас модального окна с автоотменой активных запросов при закрытии */
    function openBaseModal(title, width, height, headerBg = '') {
        activeAbort?.abort();
        document.querySelectorAll('.mshhlpr-modal-overlay').forEach(el => el.remove());

        const ov = document.createElement('div');
        ov.className = 'mshhlpr-modal-overlay';
        ov.innerHTML = `
            <div class="mshhlpr-modal-content" style="width:${width};max-width:98vw;height:${height};max-height:92vh;display:flex;flex-direction:column;overflow:hidden;">
                <div class="mshhlpr-modal-header" style="flex-shrink:0;padding:12px 20px;${headerBg ? `background:${headerBg}!important;` : ''}">
                    <span style="font-size:15px;">${title}</span>
                    <button class="mshhlpr-modal-close">×</button>
                </div>
                <div class="msh-modal-body-slot" style="flex:1;display:flex;flex-direction:column;overflow:hidden;background:#fff;"></div>
            </div>`;
        document.body.appendChild(ov);

        const close = () => { activeAbort?.abort(); ov.remove(); };
        ov.querySelector('.mshhlpr-modal-close').onclick = close;
        ov.onclick = e => e.target === ov && close();
        return { ov, bodySlot: ov.querySelector('.msh-modal-body-slot'), close };
    }

    /** Универсальный генератор HTML полной карточки ученика */
    function buildFullCardHtml(info, opts = {}) {
        const parentsHtml = (info.parents || []).map(p => `
            <div style="background:#fff;border:1px solid #e2e8f0;border-radius:6px;padding:10px;margin-bottom:6px;">
                <div style="font-weight:700;color:#2e7d32;font-size:13px;">👤 ${p.type || 'Представитель'}: ${p.name || 'Имя не указано'}</div>
                <div style="font-size:12px;color:#475569;display:grid;grid-template-columns:1fr 1fr;gap:4px;margin-top:4px;">
                    <div>📞 ${p.phone_number || '—'}</div><div>📧 ${p.email ? `<a href="mailto:${p.email}" style="color:#2e7d32">${p.email}</a>` : '—'}</div>
                    <div style="grid-column:span 2;color:#64748b;">СНИЛС: ${p.snils || '—'}</div>
                </div>
            </div>`).join('') || '<div style="color:#94a3b8;font-size:12px;">Информация о представителях отсутствует.</div>';

        return `
            <div class="mshhlpr-modal-header" style="padding:16px 20px;flex-direction:column;align-items:flex-start;border-radius:8px;">
                <div style="display:flex;justify-content:space-between;width:100%;align-items:center;">
                    <span style="font-size:11px;opacity:.85;text-transform:uppercase;">Карточка ученика</span>
                    ${opts.backBtn ? `<button id="msh-ap-back" style="background:rgba(255,255,255,0.2);border:none;color:#fff;border-radius:4px;padding:3px 8px;cursor:pointer;font-size:11px;font-weight:600;">⬅ К списку ФИО класса</button>` : ''}
                </div>
                <h2 style="margin:4px 0 0 0;font-size:22px;color:#fff;">${info.fio}</h2>
                <div style="display:flex;gap:8px;margin-top:10px;width:100%;align-items:center;flex-wrap:wrap;">
                    <span class="mshhlpr-badge mshhlpr-badge-green" style="${BADGE_STYLE}">🎓 Класс: ${info.cls}</span>
                    <span class="mshhlpr-badge mshhlpr-badge-green" style="${BADGE_STYLE}">👩‍🏫 Кл. рук: <span id="msh-c-mentor">${info.mentor}</span></span>
                    ${opts.profileLink ? `<a href="${location.origin}/teacher/group-management/student-card/${info.id}" target="_blank" style="margin-left:auto;text-decoration:none;"><button class="mshhlpr-universal-toggle-btn" style="background:#fff!important;color:#2e7d32!important;border:none!important;padding:4px 10px!important;cursor:pointer;font-size:12px!important;">🔗 Профиль в МЭШ</button></a>` : ''}
                </div>
            </div>
            <div style="display:flex;flex-direction:column;padding:14px 0;gap:12px;">
                <div class="mshhlpr-grid-2">
                    <div class="mshhlpr-info-card" style="padding:14px;">
                        <h4 class="mshhlpr-info-title" style="margin-bottom:10px;">Личные данные</h4>
                        <div class="mshhlpr-info-row" style="font-size:13px;">
                            <div class="mshhlpr-info-label">Возраст:</div><div><b>${info.age || '—'}</b></div>
                            <div class="mshhlpr-info-label">Пол:</div><div><b>${info.sex || '—'}</b></div>
                            <div class="mshhlpr-info-label">Дата рожд:</div><div><b>${info.birthDate || '—'}</b></div>
                            <div class="mshhlpr-info-label">СНИЛС:</div><div style="font-family:monospace;">${info.snils || '—'}</div>
                            <div class="mshhlpr-info-label">Телефон:</div><div><b>${info.phone || '—'}</b></div>
                            <div class="mshhlpr-info-label">Email:</div><div><b>${info.email || '—'}</b></div>
                        </div>
                    </div>
                    <div class="mshhlpr-info-card" style="padding:14px;">
                        <h4 class="mshhlpr-info-title" style="margin-bottom:10px;">Школьная информация</h4>
                        <div class="mshhlpr-info-row" style="font-size:13px;">
                            ${info.building ? `<div class="mshhlpr-info-label">Корпус:</div><div><b>${info.building}</b></div>` : ''}
                            <div class="mshhlpr-info-label">Логин МЭШ:</div><div style="font-family:monospace;font-weight:700;color:#2e7d32;">${info.login || '—'}</div>
                            <div class="mshhlpr-info-label">Пропуски:</div><div><b id="msh-c-att">${info.absences ?? '—'}</b></div>
                            <div class="mshhlpr-info-label">Физкультура:</div><div><b>${info.peGroup || '—'}</b></div>
                            <div class="mshhlpr-info-label">ID в МЭШ:</div><div style="font-size:11px;color:#94a3b8;font-family:monospace;">${info.id}</div>
                        </div>
                    </div>
                </div>
                <div><h4 class="mshhlpr-info-title" style="margin-bottom:8px;">Семья / Представители</h4><div>${parentsHtml}</div></div>
                ${opts.statusFooter ? `<div id="msh-c-status" style="font-size:10.5px;color:#94a3b8;text-align:right;">⚡ Данные из кэша. Запрос актуализации...</div>` : ''}
            </div>`;
    }

    // =========================================================================
    // 2. ЕДИНАЯ АВТОРИЗАЦИЯ И ЗАГРУЗКА СПРАВОЧНИКОВ ШКОЛЫ
    // =========================================================================
    async function ensureAuth() {
        const auth = (typeof getMeshAuthSession === 'function') ? await getMeshAuthSession() : null;
        let token = auth?.token, profileId = auth?.profileId, aid = auth?.aid;
        if (!token) throw new Error('Сессионный токен не найден. Обновите страницу.');

        if (state.profileId && profileId && String(profileId) !== String(state.profileId)) {
            state.schoolId = null; state.isCatalogLoaded = false;
            state.classes = []; state.teachers = []; state.rooms = []; state.buildings = [];
            state.bldMap.clear(); state.teacherMap.clear(); state.roomMap.clear(); state.roomBldMap.clear();
            state.groupCache.clear(); state.myGroupIds.clear();
            state.marksCache.clear(); state.periodsScheduleCache.clear();
        }

        state.token = token;
        state.profileId = profileId || state.profileId || "";
        state.aid = resolveCurrentAid(aid);

        if (state.schoolId && state.profileId) return { token: state.token, pid: state.profileId, aid: state.aid };

        const ctrl = new AbortController(), tid = setTimeout(() => ctrl.abort(), 6000);
        try {
            const r = await fetch(`${getApiBase()}/api/ej/acl/v1/sessions`, {
                method: "POST", signal: ctrl.signal,
                headers: { "accept": "application/json", "content-type": "application/json", "authorization": `Bearer ${state.token}`, "x-mes-subsystem": "teacherweb", "x-mes-hostid": "9", "x-mes-roleid": "9" },
                body: JSON.stringify({ auth_token: state.token })
            });
            if (r.ok) {
                const d = await r.json();
                const t = d.profiles?.find(p => p.type === 'teacher' || p.profile_type === 'teacher') || d.profiles?.[0];
                state.schoolId = t?.school_id || t?.organization_id || d.school_id || null;
                if (!state.profileId) state.profileId = t?.id || "";
            }
        } catch {} finally { clearTimeout(tid); }

        return { token: state.token, pid: state.profileId, aid: state.aid };
    }

    async function apiGet(url, sub = 'teacherweb', extSignal = null, timeoutMs = 7000) {
        await ensureAuth();
        const apiBase = getApiBase();
        const resolvedUrl = url.startsWith('http') ? url.replace('${getApiBase()}', apiBase) : `${apiBase}${url.startsWith('/') ? '' : '/'}${url}`;
        const ctrl = new AbortController(), tid = setTimeout(() => ctrl.abort(), timeoutMs);
        if (extSignal) {
            if (extSignal.aborted) { clearTimeout(tid); throw new DOMException('Aborted', 'AbortError'); }
            extSignal.addEventListener('abort', () => ctrl.abort(), { once: true });
        }
        try {
            const r = await fetch(resolvedUrl, {
                headers: { "authorization": `Bearer ${state.token}`, "profile-id": String(state.profileId), "x-mes-subsystem": sub, "x-mes-hostid": "9", "x-mes-roleid": "9", "aid": state.aid, "accept": "application/json" },
                signal: ctrl.signal
            });
            return r.ok ? await r.json() : null;
        } catch (e) {
            if (extSignal?.aborted) throw new DOMException('Aborted', 'AbortError');
            return null;
        } finally { clearTimeout(tid); }
    }

    /** Загружает и кэширует в RAM справочники школы: звонки, кабинеты, корпуса, классы и учителей */
    async function preloadSchoolCatalogs() {
        await ensureAuth();
        if (state.isCatalogLoaded) return true;
        if (state.isCatalogLoading) {
            while (state.isCatalogLoading) await sleep(80);
            return state.isCatalogLoaded;
        }
        state.isCatalogLoading = true;

        try {
            const bStore = await new Promise(r => chrome.storage.local.get(['activeTeacher', 'profiles', 'globalBellSchedule'], r));
            const act = (typeof getMeshActiveTeacher === 'function' ? getMeshActiveTeacher(bStore) : bStore?.activeTeacher);
            const bText = (act && bStore?.profiles?.[act]?.bellSchedule) || bStore?.globalBellSchedule || DEFAULT_BELLS;
            state.parsedBells = bText.split('\n').map((l, i) => {
                const m = l.match(/(?:(\d+)\s*урок\s*)?(\d{1,2}[:.]\d{2})\s*-\s*(\d{1,2}[:.]\d{2})/i);
                return m ? { num: m[1] ? +m[1] : (i + 1), start: timeToM(m[2]), end: timeToM(m[3]), timeStr: `${m[2].replace('.', ':')}-${m[3].replace('.', ':')}` } : null;
            }).filter(b => b && b.start !== null).sort((a, b) => a.start - b.start);

            const sq = state.schoolId ? `&school_id=${state.schoolId}` : '';
            const [rList, bList, cPage1, tPage1, myProf] = await Promise.all([
                apiGet(`${getApiBase()}/api/ej/core/teacher/v1/rooms?per_page=300${sq}`, 'teacherweb'),
                apiGet(`${getApiBase()}/api/ej/core/teacher/v1/buildings?per_page=100${sq}`, 'teacherweb'),
                apiGet(`${getApiBase()}/api/ej/core/teacher/v1/class_units?per_page=100&page=1${sq}`, 'teacherweb'),
                apiGet(`${getApiBase()}/api/ej/core/teacher/v1/teacher_profiles?per_page=100&page=1${sq}`, 'teacherweb'),
                state.profileId ? apiGet(`${getApiBase()}/api/ej/core/teacher/v1/teacher_profiles/${state.profileId}?with_assigned_groups=true&with_replacement_groups=true`, 'teacherweb') : null
            ]);

            state.myGroupIds = new Set([...(myProf?.assigned_group_ids || []), ...(myProf?.replacement_group_ids || [])].map(Number));
            state.rooms = Array.isArray(rList) ? rList : (rList?.rooms || []);
            state.buildings = Array.isArray(bList) ? bList : (bList?.buildings || []);
            state.bldMap.clear(); state.buildings.forEach(b => state.bldMap.set(b.id, b.name));
            state.roomMap.clear(); state.roomBldMap.clear();
            state.rooms.forEach(r => {
                const rNum = (r.number !== undefined && r.number !== null && String(r.number).trim()) ? String(r.number).trim() : '';
                const rName = (r.name && String(r.name).trim()) ? String(r.name).trim() : '';
                const display = rNum || rName || '—';
                state.roomMap.set(r.id, display);
                state.roomMap.set(String(r.id), display);
                if (r.building_id && state.bldMap.has(r.building_id)) {
                    const bld = state.bldMap.get(r.building_id);
                    state.roomBldMap.set(r.id, bld);
                    state.roomBldMap.set(String(r.id), bld);
                }
            });

            const rawTeachers = [];
            const pushPage = res => {
                const list = Array.isArray(res) ? res : (res?.teacher_profiles || res?.data || []);
                rawTeachers.push(...list);
                return list.length;
            };
            if (pushPage(tPage1) === 100) {
                for (let page = 2; page <= 10; page++) {
                    const res = await apiGet(`${getApiBase()}/api/ej/core/teacher/v1/teacher_profiles?per_page=100&page=${page}${sq}`, 'teacherweb');
                    if (pushPage(res) < 100) break;
                }
            }

            state.teacherMap.clear();
            state.teachers = rawTeachers.map(t => {
                const u = t.user || t.person || t;
                const fio = `${u.last_name || ''} ${u.first_name || ''} ${u.middle_name || ''}`.trim() || `Учитель #${t.id}`;
                const bld = (t.buildings?.[0]?.name) || state.bldMap.get(t.building_ids?.[0] || t.building_id) || state.roomBldMap.get(t.room_id) || null;
                state.teacherMap.set(t.id, fio);
                return { id: t.id, fio, buildingName: bld };
            }).filter(t => t.fio.length > 2).sort((a, b) => a.fio.localeCompare(b.fio, 'ru'));

            const rawClasses = [];
            const seenClassIds = new Set();
            const pushClasses = res => {
                const list = Array.isArray(res) ? res : (res?.class_units || res?.data || []);
                list.forEach(c => {
                    if (c && c.id && !seenClassIds.has(c.id)) {
                        seenClassIds.add(c.id);
                        rawClasses.push(c);
                    }
                });
                return list.length;
            };
            if (pushClasses(cPage1) === 100) {
                for (let page = 2; page <= 15; page++) {
                    const res = await apiGet(`${getApiBase()}/api/ej/core/teacher/v1/class_units?per_page=100&page=${page}${sq}`, 'teacherweb');
                    if (pushClasses(res) < 100) break;
                }
            }

            state.classes = rawClasses.map(c => ({
                id: c.id,
                name: (c.name || c.unit_name || `Класс #${c.id}`).trim(),
                buildingName: state.bldMap.get(c.building_id) || null,
                studentCount: c.student_count ?? null,
                mentorName: state.teacherMap.get(c.mentor_ids?.[0] || c.mentor_id) || 'Не назначен'
            })).sort((a, b) => (getClassParallelNum(a.name) || 0) - (getClassParallelNum(b.name) || 0) || a.name.localeCompare(b.name, undefined, { numeric: true }));

            state.isCatalogLoaded = true;
        } finally { state.isCatalogLoading = false; }
        return true;
    }

    // =========================================================================
    // 3. МОДУЛЬ 1: ПОИСК И ЭКСПОРТ СВОИХ УЧЕНИКОВ
    // =========================================================================
    function openOwnPupilsModal() {
        const { bodySlot } = openBaseModal('👥 Поиск и экспорт своих учеников', '1050px', '90vh');

        bodySlot.innerHTML = `
            <div style="padding:10px 20px;background:#f8fafc;border-bottom:1px solid #e2e8f0;display:flex;flex-direction:column;gap:8px;flex-shrink:0;">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;">
                    <div id="msh-cache-text" style="font-size:12.5px;color:#475569;line-height:1.35;">⏳ Загрузка...</div>
                    <div style="display:flex;gap:6px;">
                        <button id="msh-btn-excel" class="mshhlpr-universal-toggle-btn mshhlpr-hidden" style="height:32px;"><span class="mshhlpr-universal-toggle-text">📂 Скачать Excel</span></button>
                        <button id="msh-btn-sync" class="mshhlpr-universal-toggle-btn" style="height:32px;"><span class="mshhlpr-universal-toggle-text">🔄 Собрать / Обновить</span></button>
                        <button id="msh-btn-stop" class="mshhlpr-btn mshhlpr-btn-danger mshhlpr-hidden" style="height:32px;">⏹️ Остановить</button>
                        <button id="msh-btn-del" class="mshhlpr-btn mshhlpr-btn-danger mshhlpr-hidden" style="height:32px;background:#fff!important;color:#dc2626!important;border-color:#fca5a5!important;">🗑️ Удалить базу</button>
                    </div>
                </div>
                <div id="msh-diff-box" class="mshhlpr-hidden" style="background:#fff;border:1px solid #bbf7d0;border-radius:6px;padding:8px 12px;"></div>
                <div id="msh-prog-wrap" class="mshhlpr-hidden" style="flex-direction:column;gap:3px;">
                    <div style="display:flex;justify-content:space-between;font-size:11px;font-weight:600;color:#16a34a;">
                        <span id="msh-prog-txt">Сбор данных...</span><span id="msh-prog-pct">0%</span>
                    </div>
                    <div style="width:100%;height:5px;background:#e2e8f0;border-radius:3px;overflow:hidden;">
                        <div id="msh-prog-bar" style="width:0%;height:100%;background:var(--mshhlpr-primary-gradient);transition:width .2s;"></div>
                    </div>
                </div>
                <div style="display:flex;gap:8px;align-items:center;">
                    <input type="text" id="msh-srch-inp" placeholder="🔎 Умный поиск (ФИО, класс, телефон, СНИЛС)..." style="flex:1;padding:6px 12px;border:1px solid #cbd5e1;border-radius:6px;font-size:13px;outline:none;">
                    <span id="msh-srch-cnt" style="font-size:11.5px;font-weight:700;color:#64748b;white-space:nowrap;">Найдено: 0</span>
                </div>
            </div>
            <div style="flex:1;display:flex;overflow:hidden;background:#f1f5f9;">
                <div id="msh-details-pane" style="flex:1;padding:18px;overflow-y:auto;background:#f8fafc;">
                    <div id="msh-empty-state" style="display:flex;flex-direction:column;align-items:center;justify-content:center;height:100%;color:#94a3b8;text-align:center;gap:8px;">
                        <div style="font-size:40px;">🔍</div>
                        <div style="font-size:15px;font-weight:600;color:#64748b;">Выберите ученика</div>
                        <div style="font-size:12px;max-width:320px;">Введите запрос и выберите ученика справа.</div>
                    </div>
                    <div id="msh-card-state" style="display:none;"></div>
                </div>
                <div style="width:320px;border-left:1px solid #e2e8f0;display:flex;flex-direction:column;background:#fff;flex-shrink:0;">
                    <ul id="msh-results-list" style="list-style:none;padding:0;margin:0;overflow-y:auto;flex:1;"></ul>
                </div>
            </div>`;

        const $ = s => bodySlot.querySelector(s);
        const [cacheTxt, diffBox, btnExcel, btnSync, btnStop, btnDel, progWrap, progBar, progTxt, progPct, srchInp, srchCnt, detailsEmpty, detailsCard, resList] = [
            $('#msh-cache-text'), $('#msh-diff-box'), $('#msh-btn-excel'), $('#msh-btn-sync'), $('#msh-btn-stop'), $('#msh-btn-del'),
            $('#msh-prog-wrap'), $('#msh-prog-bar'), $('#msh-prog-txt'), $('#msh-prog-pct'), $('#msh-srch-inp'), $('#msh-srch-cnt'),
            $('#msh-empty-state'), $('#msh-card-state'), $('#msh-results-list')
        ];

        let crawlerAbort = { aborted: false }, flatList = [], selectedId = null, currentPid = null;

        function indexFlatList(groupedData) {
            flatList = [];
            const seen = new Set();
            if (!groupedData) return;
            for (const [cls, list] of Object.entries(groupedData)) {
                list.forEach(s => {
                    const id = s["ID System"] || s.id;
                    if (id && !seen.has(id)) {
                        seen.add(id);
                        flatList.push({
                            ...s, cleanCls: cls,
                            _idx: `${s["ФИО"]} ${cls} ${s["Email"]} ${s["Логин МЭШ"]}`.toLowerCase(),
                            _num: `${s["Телефон"]} ${s["СНИЛС"]}`.replace(/\D/g, '')
                        });
                    }
                });
            }
            flatList.sort((a, b) => (a["ФИО"] || '').localeCompare(b["ФИО"] || '', 'ru'));
        }

        function updateState(mode, data = null) {
            const isSync = mode === 'syncing', hasDb = mode === 'has_db';
            toggleVis(btnSync, !isSync); toggleVis(btnStop, isSync);
            toggleVis(btnExcel, hasDb && !isSync); toggleVis(btnDel, hasDb && !isSync);
            toggleVis(progWrap, isSync);
            srchInp.disabled = !hasDb || isSync;

            if (hasDb && data) {
                indexFlatList(data.data);
                cacheTxt.innerHTML = `<b>База сохранена</b> | Обновлено: <b>${data.date}</b><br>Классов: <b>${Object.keys(data.data).length}</b>, учеников: <b>${flatList.length}</b>`;
                renderResults(srchInp.value);
            } else if (mode === 'no_db') {
                flatList = [];
                cacheTxt.innerHTML = `⚠️ База не сформирована. Нажмите <b>«Собрать / Обновить»</b> для поиска и экспорта.`;
                resList.innerHTML = `<li style="padding:25px;text-align:center;color:#94a3b8;font-size:12px;">База пуста.</li>`;
                detailsEmpty.style.display = 'flex'; detailsCard.style.display = 'none'; srchCnt.textContent = 'Найдено: 0';
            }
        }

        async function checkCache() {
            try {
                currentPid = (await ensureAuth()).pid;
                const kD = `mesh_students_data_${currentPid}`, kT = `mesh_students_date_${currentPid}`;
                chrome.storage.local.get([kD, kT], r => r[kD] ? updateState('has_db', { data: r[kD], date: r[kT] }) : updateState('no_db'));
            } catch { updateState('no_db'); }
        }
        checkCache();

        function renderResults(q = '') {
            const clean = q.trim().toLowerCase(), tokens = clean.split(/\s+/), digits = clean.replace(/\D/g, '');
            const res = !clean ? flatList : flatList.filter(s => tokens.every(t => s._idx.includes(t) || (digits.length >= 3 && s._num.includes(digits))));
            srchCnt.textContent = `Найдено: ${res.length}`;
            resList.innerHTML = '';
            if (!res.length) { resList.innerHTML = '<li style="padding:20px;text-align:center;color:#94a3b8;font-size:12px;">Ничего не найдено</li>'; return; }

            res.slice(0, 70).forEach(st => {
                const id = st["ID System"] || st.id, li = document.createElement('li');
                li.style.cssText = `padding:8px 12px;border-bottom:1px solid #f1f5f9;cursor:pointer;background:${selectedId === id ? '#e0f2fe' : '#fff'};`;
                li.innerHTML = `<div style="display:flex;justify-content:space-between;align-items:center;"><b style="font-size:13px;color:#1e293b;text-overflow:ellipsis;white-space:nowrap;overflow:hidden;">${st["ФИО"]}</b><span style="font-size:11px;color:#2e7d32;font-weight:700;border:1px solid #dcfce7;padding:1px 5px;border-radius:3px;">${st.cleanCls}</span></div>
                                <div style="font-size:11px;color:#64748b;margin-top:2px;">ДР: ${st["Дата рождения"] || '—'} ${st["Телефон"] !== '—' ? '• 📞 ' + st["Телефон"] : ''}</div>`;
                li.onclick = () => {
                    selectedId = id;
                    const prevScroll = resList.scrollTop;
                    renderResults(srchInp.value);
                    resList.scrollTop = prevScroll;
                    renderOwnStudentCard(st);
                };
                resList.appendChild(li);
            });
        }
        srchInp.oninput = () => renderResults(srchInp.value);

        async function renderOwnStudentCard(st) {
            detailsEmpty.style.display = 'none'; detailsCard.style.display = 'block';
            const id = st["ID System"] || st.id;

            detailsCard.innerHTML = buildFullCardHtml({
                id, fio: st["ФИО"], cls: st.cleanCls || st["Класс"] || '—', mentor: 'загрузка...',
                age: st["Возраст"], sex: st["Пол"] === 'М' ? '👦 Муж' : (st["Пол"] === 'Ж' ? '👧 Жен' : '—'),
                birthDate: st["Дата рождения"], snils: st["СНИЛС"], phone: st["Телефон"], email: st["Email"],
                login: st["Логин МЭШ"], absences: '⏳ ...', peGroup: st["Группа здоровья"], parents: st.rawParents
            }, { profileLink: true, statusFooter: true });

            activeAbort?.abort();
            activeAbort = new AbortController();
            const signal = activeAbort.signal;

            const live = await apiGet(`${getApiBase()}/api/ej/core/teacher/v1/student_profiles/${id}?with_user_info=true&with_attendances_count=true`, 'teacherweb', signal).catch(() => null);
            if (signal.aborted) return;

            const mEl = detailsCard.querySelector('#msh-c-mentor'), aEl = detailsCard.querySelector('#msh-c-att'), sEl = detailsCard.querySelector('#msh-c-status');
            if (live) {
                mEl.textContent = live.mentors?.[0]?.name || 'Не назначен';
                const att = live.non_attendance || 0;
                aEl.textContent = att; aEl.style.color = att > 30 ? '#dc2626' : '#1e293b';
                sEl.innerHTML = '✅ Данные сверены с сервером';
            } else {
                mEl.textContent = '—'; aEl.textContent = '—';
                sEl.textContent = '⚡ Показаны локальные данные';
            }
        }

        btnExcel.onclick = () => {
            if (!currentPid) return alert('Ошибка идентификации профиля');
            chrome.storage.local.get(`mesh_students_data_${currentPid}`, d => d[`mesh_students_data_${currentPid}`] ? exportToExcel(d[`mesh_students_data_${currentPid}`]) : alert('База пуста'));
        };

        btnDel.onclick = () => {
            if (!currentPid || !confirm('Удалить сохранённую базу с этого компьютера?')) return;
            chrome.storage.local.remove([`mesh_students_data_${currentPid}`, `mesh_students_date_${currentPid}`], () => { toggleVis(diffBox, false); updateState('no_db'); });
        };

        btnSync.onclick = async () => {
            if (typeof XLSX === 'undefined') return alert('Ошибка: библиотека XLSX не найдена.');
            if (!currentPid) {
                try { currentPid = (await ensureAuth()).pid; } catch { return alert('Не удалось получить токен. Обновите страницу.'); }
            }
            const kD = `mesh_students_data_${currentPid}`, kT = `mesh_students_date_${currentPid}`;
            const oldData = await new Promise(r => chrome.storage.local.get(kD, d => r(d[kD] || null)));

            crawlerAbort.aborted = false;
            updateState('syncing');
            btnStop.onclick = () => { crawlerAbort.aborted = true; progTxt.textContent = 'Остановка...'; };

            try {
                const finalData = await runOwnPupilsCrawler(crawlerAbort, (done, tot, txt) => {
                    const pct = Math.round((done / Math.max(1, tot)) * 100);
                    progBar.style.width = `${pct}%`; progPct.textContent = `${pct}%`; progTxt.textContent = txt;
                });
                if (crawlerAbort.aborted) { alert('Сбор остановлен. Данные сохранены без изменений.'); return checkCache(); }
                if (finalData) {
                    const date = new Date().toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
                    chrome.storage.local.set({ [kD]: finalData, [kT]: date }, () => {
                        updateState('has_db', { data: finalData, date });
                        renderDiff(diffBox, oldData, finalData);
                    });
                }
            } catch (e) { alert('Ошибка: ' + e.message); checkCache(); }
        };
    }

    async function runOwnPupilsCrawler(abortCtrl, onProgress) {
        const { pid, aid } = await ensureAuth();
        onProgress(0, 100, 'Запрос классов...');

        const prof = await apiGet(`${getApiBase()}/api/ej/core/teacher/v1/teacher_profiles/${pid}?with_assigned_groups=true&with_replacement_groups=true`, 'teacherweb');
        const groupIds = prof?.assigned_group_ids || [];
        if (!groupIds.length) throw new Error('Классы не найдены.');

        onProgress(5, 100, 'Консолидация групп...');
        let groupsData = await apiGet(`${getApiBase()}/api/ej/plan/teacher/v1/groups?page=1&academic_year_id=${aid}&group_ids=${groupIds.join(',')}&with_periods_schedule_id=true&per_page=300`, 'journalw');
        if (!Array.isArray(groupsData)) groupsData = groupsData?.groups || [];

        const classMap = new Map();
        groupsData.forEach(g => {
            const raw = (g.short_name || g.name || '').trim();
            const m = raw.match(/\b\d{1,2}[-_ ]?[А-Яа-яA-Za-z]?\d*\b/);
            const cls = g.class_unit_name?.trim() || (m ? m[0].replace('_', '-').replace(/\s+/g, '') : (raw || `Группа_${g.id}`));
            if (!classMap.has(cls)) classMap.set(cls, new Set());
            (g.student_ids || []).forEach(id => classMap.get(cls).add(id));
        });

        const uniqueClasses = Array.from(classMap.entries()).map(([cls, ids]) => ({ cls, ids: Array.from(ids) }))
            .sort((a, b) => a.cls.localeCompare(b.cls, undefined, { numeric: true }));

        const finalData = {};
        let consecErrors = 0;

        for (let i = 0; i < uniqueClasses.length; i++) {
            if (abortCtrl.aborted) break;
            const { cls, ids } = uniqueClasses[i];
            if (!ids.length) { finalData[cls] = []; continue; }

            const resArr = new Array(ids.length), exec = [];
            for (let sIdx = 0; sIdx < ids.length; sIdx++) {
                const sid = ids[sIdx];
                const p = (async () => {
                    if (abortCtrl.aborted) return null;
                    if (consecErrors >= 4) throw new Error('МЭШ вернул много ошибок подряд (лимит или сбой). Сбор прерван.');
                    onProgress(i + (sIdx / ids.length), uniqueClasses.length, `${cls}: ученик ${sIdx + 1}/${ids.length}`);

                    for (let attempt = 0; attempt < 2; attempt++) {
                        const raw = await apiGet(`${getApiBase()}/api/ej/core/teacher/v1/student_profiles/${sid}?with_user_info=true&with_attendances_count=true`, 'teacherweb');
                        if (raw) { consecErrors = 0; return parseStudent(raw, cls); }
                        consecErrors++;
                        await sleep(800);
                    }
                    return { "ID System": sid, "Класс": cls, "ФИО": `Ошибка загрузки (ID: ${sid})`, "Пол": "—", "Дата рождения": "—", "Возраст": "—", "Телефон": "—", "Email": "—", "СНИЛС": "—", "Логин МЭШ": "—", "Группа здоровья": "—", "Родитель 1": "Ошибка", "Родитель 2": "", rawParents: [] };
                })().then(r => resArr[sIdx] = r);

                exec.push(p);
                if (exec.length >= 4) await Promise.race(exec);
            }
            await Promise.all(exec);

            finalData[cls] = resArr.filter(Boolean).sort((a, b) => a["ФИО"].localeCompare(b["ФИО"], 'ru'));
            await sleep(250);
        }
        return finalData;
    }

    function parseStudent(raw, cls) {
        const u = raw.user || raw.person || raw;
        const fio = u.full_name || raw.user_name || `${u.last_name || ''} ${u.first_name || ''} ${u.middle_name || ''}`.trim() || 'Без имени';
        const parents = raw.parents || [];
        const fmtP = p => p ? `[${p.type || 'Представитель'}] ${p.name || ''}\nТел: ${p.phone_number || '—'}\nEmail: ${p.email || '—'}\nСНИЛС: ${p.snils || '—'}` : '';

        return {
            "ID System": raw.id, "Класс": cls, "ФИО": fio,
            "Пол": (u.sex || raw.sex) === 'male' ? 'М' : ((u.sex || raw.sex) === 'female' ? 'Ж' : '—'),
            "Дата рождения": u.birth_date || raw.birth_date || '—', "Возраст": raw.age ? `${raw.age} лет` : '—',
            "Телефон": u.phone_number || raw.phone_number || '—', "Email": u.email || raw.email || '—',
            "СНИЛС": raw.snils || '—', "Логин МЭШ": raw.gusoev_login || '—',
            "Группа здоровья": PE_GROUPS[raw.physical_training_group_id] || '—',
            "Родитель 1": fmtP(parents[0]), "Родитель 2": fmtP(parents[1]),
            rawParents: parents
        };
    }

    function renderDiff(box, oldD, newD) {
        if (!oldD) {
            toggleVis(box, true); box.style.borderColor = '#bbf7d0';
            box.innerHTML = `<div style="font-size:12px;font-weight:700;color:#16a34a;">✨ База сохранена впервые</div><div style="font-size:11px;color:#64748b;">При следующих обновлениях здесь появится статистика движения контингента.</div>`;
            return;
        }
        const mapOld = new Map(), mapNew = new Map();
        Object.entries(oldD).forEach(([cls, l]) => l.forEach(s => s["ID System"] && mapOld.set(String(s["ID System"]), { name: s["ФИО"], cls })));
        Object.entries(newD).forEach(([cls, l]) => l.forEach(s => s["ID System"] && mapNew.set(String(s["ID System"]), { name: s["ФИО"], cls })));

        const added = [], trans = [], rem = [];
        mapNew.forEach((v, id) => {
            if (!mapOld.has(id)) added.push(v);
            else if (mapOld.get(id).cls !== v.cls) trans.push({ name: v.name, from: mapOld.get(id).cls, to: v.cls });
        });
        mapOld.forEach((v, id) => { if (!mapNew.has(id)) rem.push(v); });

        toggleVis(box, true);
        if (!added.length && !trans.length && !rem.length) {
            box.style.borderColor = '#e2e8f0';
            box.innerHTML = `<div style="font-size:12px;font-weight:600;color:#16a34a;">✨ Состав классов не изменился</div>`;
            return;
        }
        box.style.borderColor = '#f59e0b';
        box.innerHTML = `
            <div style="font-size:11.5px;font-weight:700;color:#b45309;margin-bottom:4px;">📊 Изменения в составе классов:</div>
            <div style="display:flex;gap:10px;font-size:11.5px;font-weight:700;margin-bottom:6px;">
                <span style="color:#16a34a;">🟢 +${added.length}</span><span style="color:#2563eb;">🔄 ${trans.length}</span><span style="color:#dc2626;">🔴 -${rem.length}</span>
            </div>
            <div style="max-height:110px;overflow-y:auto;font-size:11.5px;display:flex;flex-direction:column;gap:3px;">
                ${added.map(s => `<div style="color:#16a34a;">🟢 <b>${s.name}</b> ➔ ${s.cls}</div>`).join('')}
                ${trans.map(s => `<div style="color:#2563eb;">🔄 <b>${s.name}</b>: ${s.from} ➔ ${s.to}</div>`).join('')}
                ${rem.map(s => `<div style="color:#dc2626;">🔴 <b>${s.name}</b> (выбыл из ${s.cls})</div>`).join('')}
            </div>`;
    }

    function exportToExcel(data) {
        const wb = XLSX.utils.book_new();
        const extractParent = (pObj, pStr) => {
            if (pObj) return { fio: (pObj.name || "—").replace(/^\[.*?\]\s*/, '').trim() || "—", type: pObj.type || "—", phone: pObj.phone_number || "—", email: pObj.email || "—", snils: pObj.snils || "—" };
            if (pStr && typeof pStr === 'string' && pStr.trim()) {
                const lines = pStr.split('\n'), firstLine = lines[0] || '';
                const getVal = pref => { const l = lines.find(x => x.toLowerCase().startsWith(pref.toLowerCase())); return l ? l.split(':').slice(1).join(':').trim() || "—" : "—"; };
                return { fio: firstLine.replace(/^\[.*?\]\s*/, '').trim() || "—", type: firstLine.match(/^\[(.*?)\]/)?.[1] || "—", phone: getVal('Тел'), email: getVal('Email'), snils: getVal('СНИЛС') };
            }
            return { fio: "—", type: "—", phone: "—", email: "—", snils: "—" };
        };

        const formatRow = (s, num) => {
            const p1 = extractParent(s.rawParents?.[0], s["Родитель 1"]), p2 = extractParent(s.rawParents?.[1], s["Родитель 2"]);
            return {
                "№": num, "ID System": s["ID System"] || s.id || "—", "ФИО": s["ФИО"] || "Без имени", "Класс": s["Класс"] || s.cleanCls || "—",
                "Пол": s["Пол"] || "—", "Дата рождения": s["Дата рождения"] || "—", "Возраст": s["Возраст"] || "—", "Телефон": s["Телефон"] || "—",
                "Email": s["Email"] || "—", "СНИЛС": s["СНИЛС"] || "—", "Логин МЭШ": s["Логин МЭШ"] || "—", "Группа здоровья": s["Группа здоровья"] || "—",
                "Родитель 1: ФИО": p1.fio, "Родитель 1: Кем приходится": p1.type, "Родитель 1: Телефон": p1.phone, "Родитель 1: Email": p1.email, "Родитель 1: СНИЛС": p1.snils,
                "Родитель 2: ФИО": p2.fio, "Родитель 2: Кем приходится": p2.type, "Родитель 2: Телефон": p2.phone, "Родитель 2: Email": p2.email, "Родитель 2: СНИЛС": p2.snils
            };
        };

        const getColsWidth = rows => rows.length ? Object.keys(rows[0]).map(k => ({ wch: Math.min(Math.max(rows.reduce((m, r) => Math.max(m, String(r[k] ?? '').length), k.length) + 3, 6), 45) })) : [];

        const allList = [], seen = new Set();
        let gIdx = 1;
        Object.values(data).forEach(list => list.forEach(s => {
            const id = s["ID System"] || s.id;
            if (id && !seen.has(id)) { seen.add(id); allList.push(formatRow(s, gIdx++)); }
        }));

        if (allList.length) {
            const wsAll = XLSX.utils.json_to_sheet(allList);
            wsAll['!cols'] = getColsWidth(allList);
            XLSX.utils.book_append_sheet(wb, wsAll, "Все ученики");
        }
        Object.entries(data).forEach(([cls, list]) => {
            if (!list.length) return;
            const rows = list.map((s, i) => formatRow(s, i + 1)), ws = XLSX.utils.json_to_sheet(rows);
            ws['!cols'] = getColsWidth(rows);
            XLSX.utils.book_append_sheet(wb, ws, cls.replace(/[\\/?*[\]]/g, '').substring(0, 31) || "Класс");
        });
        XLSX.writeFile(wb, `База_учеников_${new Date().toISOString().slice(0, 10)}.xlsx`);
    }

    // =========================================================================
    // 4. МОДУЛЬ 2: ДАННЫЕ ВСЕХ УЧЕНИКОВ ШКОЛЫ
    // =========================================================================

    const escapeHtml = s => String(s ?? '').replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));

    async function fetchClassStudentsOnDemand(clsObj, signal) {
        let items = [];
        for (const offset of [0, -1, -2, 1]) {
            const w = getWeekRange(new Date(), offset);
            const raw = await apiGet(`${getApiBase()}/api/ej/plan/teacher/v1/schedule_items?academic_year_id=${state.aid}&class_unit_id=${clsObj.id}&from=${w.from}&to=${w.to}&original=true&per_page=400`, 'journalw', signal);
            items = Array.isArray(raw) ? raw : (raw?.schedule_items || []);
            if (items.length) break;
        }
        const gIds = [...new Set(items.map(l => l.group_id).filter(Boolean))];
        if (!gIds.length) return [];

        const sIds = new Set(), ownIds = new Set();
        for (let i = 0; i < gIds.length; i += 50) {
            const raw = await apiGet(`${getApiBase()}/api/ej/plan/teacher/v1/groups?group_ids=${gIds.slice(i, i + 50).join(',')}&academic_year_id=${state.aid}&per_page=100`, 'journalw', signal);
            (Array.isArray(raw) ? raw : (raw?.groups || [])).forEach(g => {
                const isMine = state.myGroupIds.has(Number(g.id));
                (g.student_ids || []).forEach(id => {
                    const numId = Number(id);
                    sIds.add(numId);
                    if (isMine) ownIds.add(numId);
                });
            });
        }
        const idsArr = [...sIds];
        if (!idsArr.length) return [];

        const namesMap = new Map();
        for (let i = 0; i < idsArr.length; i += 60) {
            const raw = await apiGet(`${getApiBase()}/api/ej/core/teacher/v1/split_chat/get_profile_full_name?profile_ids=${idsArr.slice(i, i + 60).join(',')}`, 'teacherweb', signal);
            if (Array.isArray(raw)) raw.forEach(it => it?.id && namesMap.set(Number(it.id), (it.full_name || it.name || '').trim()));
        }

        const bldName = clsObj.buildingName || 'Корпус не указан';
        return idsArr.map(id => {
            const name = namesMap.get(id) || `Ученик (ID: ${id})`;
            return {
                id,
                "ID System": id,
                fio: name,
                "ФИО": name,
                className: clsObj.name,
                "Класс": clsObj.name,
                cleanCls: clsObj.name,
                buildingName: bldName,
                mentorName: clsObj.mentorName || 'Не назначен',
                isOwn: ownIds.has(id)
            };
        }).sort((a, b) => a.fio.localeCompare(b.fio, 'ru'));
    }

    async function runSchoolPupilsCrawler(abortCtrl, onProgress, existingData = null) {
        await preloadSchoolCatalogs();
        const classes = state.classes || [];
        if (!classes.length) throw new Error('Список классов школы не загружен.');

        const finalData = existingData ? { ...existingData } : {};
        const total = classes.length;
        let consecErrors = 0;

        for (let i = 0; i < total; i++) {
            if (abortCtrl.aborted) break;
            const cls = classes[i];
            onProgress(i, total, `Загрузка: класс ${cls.name} (${i + 1}/${total})...`);

            try {
                const list = await fetchClassStudentsOnDemand(cls, null);
                if (list) {
                    finalData[cls.name] = list;
                    consecErrors = 0;
                }
            } catch (err) {
                consecErrors++;
                if (consecErrors >= 6) {
                    throw new Error('МЭШ вернул много ошибок подряд (лимит или сбой). Сбор прерван.');
                }
            }

            onProgress(i + 1, total, `${cls.name}: загружено ${finalData[cls.name]?.length || 0} уч.`);
            await sleep(150);
        }

        return finalData;
    }

    function openAllPupilsModal() {
        const { ov, bodySlot } = openBaseModal('🏫 Данные всех учеников школы', '1150px', '90vh');
        bodySlot.style.background = '#f1f5f9';
        bodySlot.innerHTML = `<div style="display:flex;justify-content:center;align-items:center;height:100%;color:#2e7d32;font-weight:600;gap:10px;"><div class="mshhlpr-loader-icon">⏳</div><span>Загрузка списка классов школы...</span></div>`;

        preloadSchoolCatalogs()
            .then(() => document.body.contains(ov) && renderAllPupilsView(bodySlot))
            .catch(e => { bodySlot.innerHTML = `<div style="padding:30px;text-align:center;color:#dc2626;font-weight:600;">❌ ${e.message}</div>`; });
    }

    function renderAllPupilsView(container) {
        const counts = {};
        state.classes.forEach(c => {
            const b = c.buildingName || 'Корпус не указан';
            counts[b] = (counts[b] || 0) + 1;
        });

        const bldOpts = `<option value="all">Все корпуса (${state.classes.length} кл.)</option>` +
            Object.entries(counts).sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true }))
                .map(([n, cnt]) => `<option value="${n}">${n} (${cnt} кл.)</option>`).join('');

        container.innerHTML = `
            <div style="display:flex;flex-direction:column;height:100%;overflow:hidden;">
                <div style="padding:10px 18px;background:#f8fafc;border-bottom:1px solid #e2e8f0;display:flex;flex-direction:column;gap:8px;flex-shrink:0;">
                    <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;">
                        <div id="msh-ap-cache-txt" style="font-size:12.5px;color:#475569;line-height:1.35;">⏳ Загрузка кэша...</div>
                        <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">
                            <button id="msh-ap-btn-excel" class="mshhlpr-universal-toggle-btn mshhlpr-hidden" style="height:32px;cursor:pointer;"><span class="mshhlpr-universal-toggle-text">📂 Скачать Excel</span></button>
                            <button id="msh-ap-copy-btn" class="mshhlpr-universal-toggle-btn mshhlpr-hidden" style="height:32px;cursor:pointer;"><span class="mshhlpr-universal-toggle-text">📋 Скопировать список</span></button>
                            <button id="msh-ap-btn-sync" class="mshhlpr-universal-toggle-btn" style="height:32px;cursor:pointer;"><span class="mshhlpr-universal-toggle-text">🔄 Собрать / Обновить</span></button>
                            <button id="msh-ap-btn-stop" class="mshhlpr-btn mshhlpr-btn-danger mshhlpr-hidden" style="height:32px;">⏹️ Остановить</button>
                            <button id="msh-ap-btn-del" class="mshhlpr-btn mshhlpr-btn-danger mshhlpr-hidden" style="height:32px;background:#fff!important;color:#dc2626!important;border-color:#fca5a5!important;">🗑️ Удалить базу</button>
                        </div>
                    </div>

                    <div id="msh-ap-diff-box" class="mshhlpr-hidden" style="background:#fff;border:1px solid #bbf7d0;border-radius:6px;padding:8px 12px;"></div>

                    <div id="msh-ap-prog-wrap" class="mshhlpr-hidden" style="flex-direction:column;gap:3px;">
                        <div style="display:flex;justify-content:space-between;font-size:11px;font-weight:600;color:#16a34a;">
                            <span id="msh-ap-prog-txt">Сбор данных по всей школе...</span>
                            <span id="msh-ap-prog-pct">0%</span>
                        </div>
                        <div style="width:100%;height:5px;background:#e2e8f0;border-radius:3px;overflow:hidden;">
                            <div id="msh-ap-prog-bar" style="width:0%;height:100%;background:var(--mshhlpr-primary-gradient);transition:width .2s;"></div>
                        </div>
                    </div>

                    <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
                        <select id="msh-ap-bld" class="mshhlpr-select" style="min-width:170px;height:32px;font-weight:600;">${bldOpts}</select>
                        <input type="text" id="msh-ap-cls-srch" class="mshhlpr-input" placeholder="🔎 Фильтр класса..." style="width:130px;height:32px;" title="Быстрый фильтр классов слева">
                        <input type="text" id="msh-ap-stu-srch" class="mshhlpr-input" placeholder="🔎 Поиск ученика по всей школе (ФИО, класс, ID)..." style="flex:1;min-width:240px;height:32px;">
                        <span id="msh-ap-stu-cnt" style="font-size:11.5px;font-weight:700;color:#64748b;white-space:nowrap;">Найдено: 0</span>
                    </div>
                </div>

                <div style="flex:1;display:flex;overflow:hidden;background:#f1f5f9;">
                    <div style="width:235px;background:#fff;border-right:1px solid #e2e8f0;display:flex;flex-direction:column;flex-shrink:0;">
                        <div style="padding:8px 12px;font-size:11.5px;font-weight:700;color:#64748b;background:#f8fafc;border-bottom:1px solid #e2e8f0;text-transform:uppercase;">Классы школы (<span id="msh-ap-cls-cnt">0</span>)</div>
                        <ul id="msh-ap-cls-list" style="list-style:none;margin:0;padding:0;overflow-y:auto;flex:1;"></ul>
                    </div>

                    <div style="width:360px;background:#fff;border-right:1px solid #e2e8f0;display:flex;flex-direction:column;flex-shrink:0;">
                        <div id="msh-ap-stu-hdr" style="padding:8px 12px;font-size:11.5px;font-weight:700;color:#64748b;background:#f8fafc;border-bottom:1px solid #e2e8f0;text-transform:uppercase;">
                            Ученики
                        </div>
                        <ul id="msh-ap-stu-list" style="list-style:none;margin:0;padding:0;overflow-y:auto;flex:1;"></ul>
                    </div>

                    <div id="msh-ap-details" style="flex:1;padding:18px;overflow-y:auto;background:#f8fafc;"></div>
                </div>
            </div>`;

        const $ = s => container.querySelector(s);
        const [cacheTxt, diffBox, btnExcel, copyBtn, btnSync, btnStop, btnDel, progWrap, progBar, progTxt, progPct, bldSel, clsSrch, stuSrch, stuCnt, clsCnt, clsListEl, stuHdr, stuListEl, detailsEl] = [
            $('#msh-ap-cache-txt'), $('#msh-ap-diff-box'), $('#msh-ap-btn-excel'), $('#msh-ap-copy-btn'),
            $('#msh-ap-btn-sync'), $('#msh-ap-btn-stop'), $('#msh-ap-btn-del'),
            $('#msh-ap-prog-wrap'), $('#msh-ap-prog-bar'), $('#msh-ap-prog-txt'), $('#msh-ap-prog-pct'),
            $('#msh-ap-bld'), $('#msh-ap-cls-srch'), $('#msh-ap-stu-srch'), $('#msh-ap-stu-cnt'),
            $('#msh-ap-cls-cnt'), $('#msh-ap-cls-list'), $('#msh-ap-stu-hdr'), $('#msh-ap-stu-list'), $('#msh-ap-details')
        ];

        let currentSchoolKey = null;
        let groupedData = {};
        let flatList = [];
        let selectedClass = null; // null -> Все классы
        let selectedStudentId = null;
        let crawlerAbort = { aborted: false };

        function indexFlatList(data) {
            flatList = [];
            const seen = new Set();
            if (!data) return;
            for (const [cls, list] of Object.entries(data)) {
                if (!Array.isArray(list)) continue;
                list.forEach(s => {
                    const id = s["ID System"] || s.id;
                    if (id && !seen.has(id)) {
                        seen.add(id);
                        const fio = s["ФИО"] || s.fio || 'Без имени';
                        const bld = s.buildingName || s["Корпус"] || '';
                        const mentor = s.mentorName || s["Кл. рук"] || '';
                        flatList.push({
                            ...s,
                            id,
                            "ID System": id,
                            fio,
                            "ФИО": fio,
                            className: s["Класс"] || s.className || cls,
                            cleanCls: cls,
                            buildingName: bld,
                            mentorName: mentor,
                            isOwn: Boolean(s.isOwn),
                            _idx: `${fio} ${cls} ${bld} ${mentor} ${id}`.toLowerCase(),
                            _num: String(id).replace(/\D/g, '')
                        });
                    }
                });
            }
            flatList.sort((a, b) => a.fio.localeCompare(b.fio, 'ru'));
        }

        function updateState(mode, data = null) {
            const isSync = mode === 'syncing', hasDb = mode === 'has_db';
            toggleVis(btnSync, !isSync);
            toggleVis(btnStop, isSync);
            toggleVis(btnExcel, hasDb && !isSync && typeof XLSX !== 'undefined');
            toggleVis(btnDel, hasDb && !isSync);
            toggleVis(progWrap, isSync);

            if (hasDb && data) {
                groupedData = data.data || {};
                indexFlatList(groupedData);
                const loadedClasses = Object.keys(groupedData).length;
                cacheTxt.innerHTML = `<b>База сохранена</b> | Обновлено: <b>${data.date}</b><br>Классов в базе: <b>${loadedClasses}</b> из ${state.classes.length}, учеников: <b>${flatList.length}</b>`;
                renderClassList();
                renderStudentList();
                if (!selectedStudentId) {
                    if (selectedClass) renderClassSummary(selectedClass, groupedData[selectedClass.name] || []);
                    else renderAllSchoolSummary();
                }
            } else if (mode === 'no_db') {
                groupedData = {};
                flatList = [];
                cacheTxt.innerHTML = `⚠️ База не сформирована. Нажмите <b>«Собрать / Обновить»</b> для загрузки всех учеников школы в кэш.`;
                renderClassList();
                renderStudentList();
                renderAllSchoolSummary();
            }
        }

        async function checkCache() {
            try {
                const auth = await ensureAuth();
                currentSchoolKey = state.schoolId || auth.pid || 'default';
                const kD = `mesh_all_pupils_data_${currentSchoolKey}`;
                const kT = `mesh_all_pupils_date_${currentSchoolKey}`;
                chrome.storage.local.get([kD, kT], r => {
                    if (r[kD] && Object.keys(r[kD]).length > 0) {
                        updateState('has_db', { data: r[kD], date: r[kT] });
                    } else {
                        updateState('no_db');
                    }
                });
            } catch {
                updateState('no_db');
            }
        }

        function renderClassList() {
            const bVal = bldSel.value;
            const q = clsSrch.value.trim().toLowerCase();
            const filteredClasses = state.classes.filter(c => {
                const bName = c.buildingName || 'Корпус не указан';
                return (bVal === 'all' || bName === bVal) &&
                       (!q || c.name.toLowerCase().includes(q) || c.mentorName.toLowerCase().includes(q));
            });

            clsCnt.textContent = filteredClasses.length;
            clsListEl.innerHTML = '';

            const isAllSel = selectedClass === null;
            const liAll = document.createElement('li');
            liAll.style.cssText = `padding:9px 12px;border-bottom:1px solid #e2e8f0;cursor:pointer;background:${isAllSel ? '#dcfce7' : '#faf5ff'};transition:all .15s;`;
            const allBadgeCount = flatList.length ? `${flatList.length} уч.` : 'вся школа';
            liAll.innerHTML = `
                <div style="display:flex;justify-content:space-between;align-items:center;">
                    <b style="font-size:13px;color:${isAllSel ? '#15803d' : '#6d28d9'};">🌟 Все классы</b>
                    <span style="font-size:11px;color:${isAllSel ? '#15803d' : '#7c3aed'};background:${isAllSel ? '#bbf7d0' : '#ede9fe'};padding:1px 6px;border-radius:10px;font-weight:700;">${allBadgeCount}</span>
                </div>
                <div style="font-size:11px;color:#64748b;margin-top:2px;">Поиск по всей школе</div>
            `;
            liAll.onclick = () => {
                selectedClass = null;
                selectedStudentId = null;
                renderClassList();
                renderStudentList();
                renderAllSchoolSummary();
            };
            clsListEl.appendChild(liAll);

            if (!filteredClasses.length) {
                const liEmpty = document.createElement('li');
                liEmpty.style.cssText = 'padding:16px;text-align:center;color:#94a3b8;font-size:12px;';
                liEmpty.textContent = 'Классы не найдены';
                clsListEl.appendChild(liEmpty);
                return;
            }

            filteredClasses.forEach(c => {
                const isSel = selectedClass?.id === c.id;
                const inDb = groupedData[c.name] && groupedData[c.name].length > 0;
                const countBadge = inDb
                    ? `<span style="font-size:11px;color:#15803d;background:#dcfce7;border:1px solid #bbf7d0;padding:1px 6px;border-radius:10px;font-weight:700;" title="Загружено в базу">💾 ${groupedData[c.name].length} уч.</span>`
                    : (c.studentCount !== null
                        ? `<span style="font-size:11px;color:#64748b;background:#f1f5f9;border:1px solid #e2e8f0;padding:1px 6px;border-radius:10px;font-weight:600;">${c.studentCount} уч.</span>`
                        : '');

                const li = document.createElement('li');
                li.style.cssText = `padding:9px 12px;border-bottom:1px solid #f1f5f9;cursor:pointer;background:${isSel ? '#dcfce7' : '#fff'};transition:all .15s;`;
                li.innerHTML = `
                    <div style="display:flex;justify-content:space-between;align-items:center;">
                        <b style="font-size:13.5px;color:${isSel ? '#15803d' : '#1e293b'};">${c.name}</b>
                        ${countBadge}
                    </div>
                    <div style="font-size:11px;color:#64748b;margin-top:3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;" title="Кл. рук: ${c.mentorName}">👩‍🏫 ${c.mentorName}</div>
                `;
                li.onclick = () => selectClass(c);
                clsListEl.appendChild(li);
            });
        }

        async function selectClass(clsObj) {
            selectedClass = clsObj;
            selectedStudentId = null;
            renderClassList();

            if (groupedData[clsObj.name] && groupedData[clsObj.name].length > 0) {
                renderStudentList();
                renderClassSummary(clsObj, groupedData[clsObj.name]);
                return;
            }

            activeAbort?.abort();
            activeAbort = new AbortController();
            const signal = activeAbort.signal;

            stuHdr.innerHTML = `<span>Класс ${clsObj.name} — загрузка...</span>`;
            stuListEl.innerHTML = `<li style="padding:40px 15px;text-align:center;color:#2e7d32;font-weight:600;"><div class="mshhlpr-loader-icon">⏳</div><div style="font-size:12.5px;margin-top:8px;">Собираем список ${clsObj.name}...</div></li>`;
            detailsEl.innerHTML = '';

            try {
                const list = await fetchClassStudentsOnDemand(clsObj, signal);
                if (signal.aborted) return;

                groupedData[clsObj.name] = list || [];
                indexFlatList(groupedData);

                if (currentSchoolKey) {
                    const kD = `mesh_all_pupils_data_${currentSchoolKey}`;
                    const kT = `mesh_all_pupils_date_${currentSchoolKey}`;
                    const date = new Date().toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
                    chrome.storage.local.set({ [kD]: groupedData, [kT]: date }, () => {
                        cacheTxt.innerHTML = `<b>База сохранена</b> | Обновлено: <b>${date}</b><br>Классов в базе: <b>${Object.keys(groupedData).length}</b> из ${state.classes.length}, учеников: <b>${flatList.length}</b>`;
                    });
                }

                renderClassList();
                renderStudentList();
                renderClassSummary(clsObj, list);
            } catch (e) {
                if (e.name !== 'AbortError') {
                    stuHdr.innerHTML = `<span>Класс ${clsObj.name} — ошибка</span>`;
                    stuListEl.innerHTML = `<li style="padding:20px;text-align:center;color:#dc2626;font-size:12px;">Не удалось загрузить список класса: ${e.message}</li>`;
                }
            }
        }

        function getFilteredStudents() {
            const q = stuSrch.value.trim().toLowerCase();
            const tokens = q ? q.split(/\s+/) : [];
            const bVal = bldSel.value;

            let list = flatList;

            if (bVal !== 'all') {
                list = list.filter(s => (s.buildingName || 'Корпус не указан') === bVal);
            }

            if (selectedClass) {
                const targetCls = selectedClass.name.toLowerCase();
                list = list.filter(s => (s.cleanCls || s.className || '').toLowerCase() === targetCls);
            }

            if (tokens.length) {
                list = list.filter(s => tokens.every(t => s._idx.includes(t)));
            }

            return list;
        }

        function renderStudentList() {
            const list = getFilteredStudents();
            stuCnt.textContent = `Найдено: ${list.length}`;
            toggleVis(copyBtn, list.length > 0);

            if (selectedClass) {
                const inDbTotal = groupedData[selectedClass.name]?.length || 0;
                stuHdr.innerHTML = `
                    <div style="display:flex;align-items:center;justify-content:space-between;width:100%;">
                        <span>Класс ${selectedClass.name}: ${list.length}${inDbTotal !== list.length ? ` из ${inDbTotal}` : ''} уч.</span>
                        <span id="msh-search-all-link" style="font-size:10.5px;color:#2e7d32;cursor:pointer;text-decoration:underline;text-transform:none;font-weight:600;" title="Сбросить класс и искать по всей школе">По всей школе</span>
                    </div>
                `;
                const searchAllLink = stuHdr.querySelector('#msh-search-all-link');
                if (searchAllLink) {
                    searchAllLink.onclick = (e) => {
                        e.stopPropagation();
                        selectedClass = null;
                        renderClassList();
                        renderStudentList();
                    };
                }
            } else {
                stuHdr.innerHTML = `<span>Вся школа: ${list.length} уч.</span>`;
            }

            if (!list.length) {
                const isSearching = Boolean(stuSrch.value.trim());
                if (isSearching) {
                    stuListEl.innerHTML = `<li style="padding:25px;text-align:center;color:#94a3b8;font-size:12px;">Ученики не найдены по запросу «<b>${escapeHtml(stuSrch.value.trim())}</b>»</li>`;
                } else if (!flatList.length) {
                    stuListEl.innerHTML = `<li style="padding:25px;text-align:center;color:#94a3b8;font-size:12.5px;">База школы пока не сформирована.<br><br>Нажмите <b>«🔄 Собрать / Обновить»</b> сверху для загрузки учеников всех классов или выберите класс слева.</li>`;
                } else {
                    stuListEl.innerHTML = `<li style="padding:25px;text-align:center;color:#94a3b8;font-size:12px;">В выбранном фильтре нет учеников</li>`;
                }
                return;
            }

            const prevScroll = stuListEl.scrollTop;
            stuListEl.innerHTML = '';

            list.slice(0, 100).forEach((st, idx) => {
                const isSel = String(selectedStudentId) === String(st.id);
                const li = document.createElement('li');
                li.style.cssText = `padding:8px 12px;border-bottom:1px solid #f1f5f9;cursor:pointer;background:${isSel ? '#e0f2fe' : '#fff'};display:flex;justify-content:space-between;align-items:center;gap:8px;transition:background .15s;`;
                li.innerHTML = `
                    <div style="display:flex;flex-direction:column;min-width:0;flex:1;">
                        <div style="display:flex;align-items:center;gap:6px;">
                            <span style="font-size:12.5px;font-weight:600;color:${isSel ? '#0369a1' : '#1e293b'};overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
                                <span style="color:#94a3b8;font-weight:400;margin-right:4px;">${idx + 1}.</span>${st.fio}
                            </span>
                            ${st.isOwn ? '<span style="font-size:9.5px;background:#dcfce7;color:#15803d;padding:1px 4px;border-radius:3px;font-weight:700;flex-shrink:0;">Мой</span>' : ''}
                        </div>
                        <div style="font-size:11px;color:#64748b;margin-top:2px;display:flex;gap:6px;align-items:center;">
                            <span style="font-size:10.5px;color:#15803d;font-weight:700;border:1px solid #dcfce7;padding:0 5px;border-radius:3px;background:#f0fdf4;flex-shrink:0;">${st.cleanCls || st.className}</span>
                            <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${st.mentorName && st.mentorName !== 'Не назначен' ? `👩‍🏫 ${st.mentorName}` : (st.buildingName || '')}</span>
                        </div>
                    </div>
                    <span style="font-size:10.5px;color:#94a3b8;font-family:monospace;flex-shrink:0;">#${st.id}</span>
                `;
                li.onclick = () => {
                    selectedStudentId = st.id;
                    stuListEl.querySelectorAll('li').forEach(item => { item.style.background = '#fff'; });
                    li.style.background = '#e0f2fe';
                    renderStudentDetails(st);
                };
                stuListEl.appendChild(li);
            });

            if (list.length > 100) {
                const liMore = document.createElement('li');
                liMore.style.cssText = 'padding:8px;text-align:center;color:#64748b;font-size:11px;background:#f8fafc;font-weight:600;';
                liMore.textContent = `Показано первых 100 из ${list.length} учеников. Уточните запрос в поиске.`;
                stuListEl.appendChild(liMore);
            }

            stuListEl.scrollTop = prevScroll;
        }

        function renderAllSchoolSummary() {
            const totalStudents = flatList.length;
            const loadedClasses = Object.keys(groupedData).length;
            const totalClasses = state.classes.length;

            detailsEl.innerHTML = `
                <div class="mshhlpr-modal-header" style="padding:16px 20px;flex-direction:column;align-items:flex-start;border-radius:8px;">
                    <div style="font-size:11px;opacity:.85;text-transform:uppercase;">База данных контингента школы</div>
                    <h2 style="margin:2px 0 0 0;font-size:22px;color:#fff;">🏫 Все ученики школы</h2>
                    <div style="display:flex;gap:8px;margin-top:10px;flex-wrap:wrap;">
                        <span class="mshhlpr-badge mshhlpr-badge-green" style="${BADGE_STYLE}">👥 Учеников в базе: ${totalStudents}</span>
                        <span class="mshhlpr-badge mshhlpr-badge-green" style="${BADGE_STYLE}">📚 Классов: ${loadedClasses} из ${totalClasses}</span>
                    </div>
                </div>
                <div class="mshhlpr-info-card" style="margin-top:14px;padding:14px;">
                    <h4 class="mshhlpr-info-title" style="margin-bottom:8px;">Быстрый поиск по всем классам</h4>
                    <p style="font-size:13px;color:#475569;line-height:1.5;margin:0 0 10px 0;">
                        Введите ФИО, класс или ID ученика в поле поиска сверху — результаты фильтруются мгновенно среди всех учащихся школы.
                    </p>
                    <div style="display:flex;flex-direction:column;gap:8px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:6px;padding:12px;font-size:12px;color:#64748b;">
                        <div>💡 <b>Поиск по всей школе:</b> выберите пункт <b>«🌟 Все классы»</b> в левом списке (он активен по умолчанию).</div>
                        <div>📂 <b>Конкретный класс:</b> кликните по любому классу слева, чтобы посмотреть его учеников.</div>
                        <div>🔄 <b>Синхронизация:</b> нажмите <b>«Собрать / Обновить»</b> для фоновой загрузки базы всей школы в локальный кэш.</div>
                    </div>
                </div>`;
        }

        function renderClassSummary(clsObj, list) {
            detailsEl.innerHTML = `
                <div class="mshhlpr-modal-header" style="padding:16px 20px;flex-direction:column;align-items:flex-start;border-radius:8px;">
                    <div style="font-size:11px;opacity:.85;text-transform:uppercase;">Сводка по классу</div>
                    <h2 style="margin:2px 0 0 0;font-size:22px;color:#fff;">Класс ${clsObj.name}</h2>
                    <div style="display:flex;gap:8px;margin-top:10px;flex-wrap:wrap;">
                        <span class="mshhlpr-badge mshhlpr-badge-green" style="${BADGE_STYLE}">👥 Учеников: ${list.length}</span>
                        <span class="mshhlpr-badge mshhlpr-badge-green" style="${BADGE_STYLE}">👩‍🏫 Кл. рук: ${clsObj.mentorName}</span>
                        <span class="mshhlpr-badge mshhlpr-badge-green" style="${BADGE_STYLE}">🏢 ${clsObj.buildingName || 'Корпус не указан'}</span>
                    </div>
                </div>
                <div class="mshhlpr-info-card" style="margin-top:14px;padding:14px;">
                    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
                        <h4 class="mshhlpr-info-title" style="margin:0;border:none;padding:0;">Полный список ФИО класса (${list.length} чел.)</h4>
                        <span style="font-size:11px;color:#64748b;">Кликните на ученика для просмотра карточки</span>
                    </div>
                    <textarea readonly style="width:100%;height:340px;font-family:monospace;font-size:12.5px;line-height:1.45;border:1px solid #cbd5e1;border-radius:8px;padding:10px;resize:vertical;background:#f8fafc;box-sizing:border-box;outline:none;">${list.map(s => s.fio || s["ФИО"]).join('\n')}</textarea>
                </div>`;
        }

        async function renderStudentDetails(st) {
            const bindBack = () => {
                detailsEl.querySelector('#msh-ap-back')?.addEventListener('click', () => {
                    selectedStudentId = null;
                    renderStudentList();
                    if (selectedClass) {
                        renderClassSummary(selectedClass, groupedData[selectedClass.name] || []);
                    } else {
                        renderAllSchoolSummary();
                    }
                });
            };

            const renderShortCard = () => {
                detailsEl.innerHTML = `
                    <div class="mshhlpr-modal-header" style="padding:16px 20px;flex-direction:column;align-items:flex-start;border-radius:8px;">
                        <div style="display:flex;justify-content:space-between;width:100%;align-items:center;">
                            <span style="font-size:11px;opacity:.85;text-transform:uppercase;">Карточка ученика</span>
                            <button id="msh-ap-back" style="background:rgba(255,255,255,0.2);border:none;color:#fff;border-radius:4px;padding:3px 8px;cursor:pointer;font-size:11px;font-weight:600;">⬅ К списку</button>
                        </div>
                        <h2 style="margin:4px 0 0 0;font-size:22px;color:#fff;">${st.fio}</h2>
                        <div style="display:flex;gap:8px;margin-top:10px;flex-wrap:wrap;align-items:center;">
                            <span class="mshhlpr-badge mshhlpr-badge-green" style="${BADGE_STYLE}">🎓 Класс: ${st.className || st.cleanCls}</span>
                            <span class="mshhlpr-badge mshhlpr-badge-green" style="${BADGE_STYLE}">👩‍🏫 Кл. рук: ${st.mentorName || '—'}</span>
                            ${st.isOwn ? '<span class="mshhlpr-badge mshhlpr-badge-green" style="background:#22c55e!important;color:#fff!important;font-weight:700;">✅ Мой ученик</span>' : ''}
                            <a href="${location.origin}/teacher/group-management/student-card/${st.id}" target="_blank" style="margin-left:auto;text-decoration:none;">
                                <button class="mshhlpr-universal-toggle-btn" style="background:#fff!important;color:#2e7d32!important;border:none!important;padding:4px 10px!important;cursor:pointer;font-size:12px!important;">🔗 Профиль в МЭШ</button>
                            </a>
                        </div>
                    </div>
                    <div class="mshhlpr-info-card" style="margin-top:14px;padding:14px;">
                        <h4 class="mshhlpr-info-title" style="margin-bottom:10px;">Школьная информация</h4>
                        <div class="mshhlpr-info-row" style="font-size:13px;">
                            <div class="mshhlpr-info-label">Корпус:</div><div><b>${st.buildingName || '—'}</b></div>
                            <div class="mshhlpr-info-label">ID в МЭШ:</div><div style="font-size:12px;color:#64748b;font-family:monospace;">${st.id}</div>
                        </div>
                    </div>`;
                bindBack();
            };

            if (!st.isOwn) return renderShortCard();

            activeAbort?.abort();
            activeAbort = new AbortController();
            const signal = activeAbort.signal;

            detailsEl.innerHTML = `<div style="padding:40px;text-align:center;color:#2e7d32;font-weight:600;"><div class="mshhlpr-loader-icon">⏳</div><div>Загрузка карточки: ${st.fio}...</div></div>`;

            const live = await apiGet(`${getApiBase()}/api/ej/core/teacher/v1/student_profiles/${st.id}?with_user_info=true&with_attendances_count=true`, 'teacherweb', signal).catch(() => null);
            if (signal.aborted) return;

            const u = live?.user || live?.person || live || {};
            if (!live || (!u.last_name && !u.full_name && !live.snils)) return renderShortCard();

            detailsEl.innerHTML = buildFullCardHtml({
                id: st.id, fio: st.fio, cls: st.className || st.cleanCls, mentor: live.mentors?.[0]?.name || st.mentorName,
                age: live.age ? `${live.age} лет` : '—',
                sex: (u.sex || live.sex) === 'male' ? '👦 Муж' : ((u.sex || live.sex) === 'female' ? '👧 Жен' : '—'),
                birthDate: u.birth_date || live.birth_date, snils: live.snils,
                phone: u.phone_number || live.phone_number, email: u.email || live.email,
                building: st.buildingName, login: live.gusoev_login,
                absences: live.non_attendance, peGroup: PE_GROUPS[live.physical_training_group_id],
                parents: live.parents
            }, { backBtn: true, profileLink: true });
            bindBack();
        }

        btnSync.onclick = async () => {
            if (!currentSchoolKey) {
                try {
                    const auth = await ensureAuth();
                    currentSchoolKey = state.schoolId || auth.pid || 'default';
                } catch {
                    return alert('Не удалось получить токен. Обновите страницу.');
                }
            }

            const kD = `mesh_all_pupils_data_${currentSchoolKey}`;
            const kT = `mesh_all_pupils_date_${currentSchoolKey}`;
            const oldData = await new Promise(r => chrome.storage.local.get(kD, d => r(d[kD] || null)));

            crawlerAbort.aborted = false;
            updateState('syncing');

            btnStop.onclick = () => {
                crawlerAbort.aborted = true;
                progTxt.textContent = 'Остановка...';
            };

            try {
                const finalData = await runSchoolPupilsCrawler(crawlerAbort, (done, tot, txt) => {
                    const pct = Math.round((done / Math.max(1, tot)) * 100);
                    progBar.style.width = `${pct}%`;
                    progPct.textContent = `${pct}%`;
                    progTxt.textContent = txt;
                }, oldData);

                if (crawlerAbort.aborted) {
                    alert('Сбор остановлен. Собранные данные сохранены.');
                }

                if (finalData && Object.keys(finalData).length > 0) {
                    const date = new Date().toLocaleString('ru-RU', {
                        day: '2-digit', month: '2-digit', year: 'numeric',
                        hour: '2-digit', minute: '2-digit'
                    });
                    chrome.storage.local.set({ [kD]: finalData, [kT]: date }, () => {
                        updateState('has_db', { data: finalData, date });
                        renderDiff(diffBox, oldData, finalData);
                    });
                } else if (!crawlerAbort.aborted) {
                    checkCache();
                }
            } catch (e) {
                alert('Ошибка при сборе базы: ' + e.message);
                checkCache();
            }
        };

        btnDel.onclick = () => {
            if (!currentSchoolKey || !confirm('Удалить сохранённую базу всех учеников школы с этого компьютера?')) return;
            const kD = `mesh_all_pupils_data_${currentSchoolKey}`;
            const kT = `mesh_all_pupils_date_${currentSchoolKey}`;
            chrome.storage.local.remove([kD, kT], () => {
                toggleVis(diffBox, false);
                updateState('no_db');
            });
        };

        btnExcel.onclick = () => {
            if (!groupedData || !Object.keys(groupedData).length) return alert('База пуста');
            exportToExcel(groupedData);
        };

        copyBtn.onclick = () => {
            const list = getFilteredStudents();
            if (!list.length) return;
            const text = list.map(s => `${s.fio}\t${s.cleanCls || s.className}\t${s.mentorName || '—'}\t${s.buildingName || '—'}\t${s.id}`).join('\n');
            navigator.clipboard.writeText(text).then(() => {
                const span = copyBtn.querySelector('.mshhlpr-universal-toggle-text');
                const orig = span.textContent;
                span.textContent = `✅ Скопировано (${list.length} чел.)!`;
                setTimeout(() => { span.textContent = orig; }, 1800);
            });
        };

        bldSel.onchange = () => {
            renderClassList();
            renderStudentList();
        };

        clsSrch.oninput = () => {
            renderClassList();
        };

        stuSrch.oninput = () => {
            renderStudentList();
        };

        checkCache();
    }

    // =========================================================================
    // 5. МОДУЛЬ 3 И 4: РАСПИСАНИЕ УЧИТЕЛЕЙ И КЛАССОВ ШКОЛЫ
    // =========================================================================
    const viewOpts = { shortClasses: false, hideNdo: false, showBuilding: false };

    const cleanRoom = s => {
        if (!s) return '—';
        const str = String(s).trim();
        if (!str || str === '—') return '—';
        const stripped = str.replace(/^(каб\.?|кабинет)\s*/i, '').trim();
        const numMatch = stripped.match(/^(\d+[\wа-яА-ЯёЁ-]*)\b/);
        if (numMatch && numMatch[1]) return numMatch[1];
        return stripped || str;
    };
    const formatFioShort = fio => {
        if (!fio || fio === '—') return '—';
        const p = fio.trim().split(/\s+/);
        return p.length === 1 ? p[0] : `${p[0]} ${p[1] ? p[1][0] + '.' : ''}${p[2] ? p[2][0] + '.' : ''}`.trim();
    };
    const extractClass = (raw, teacher, ndo) => {
        if (!raw || ndo) return raw || '—';
        const tParts = (teacher || '').toLowerCase().split(/\s+/).filter(p => p.length > 2);
        const clean = String(raw).split(/\s+/).filter(w => !/^[а-яёa-z]\.([а-яёa-z]\.?)?$/i.test(w) && !tParts.some(p => w.toLowerCase().replace(/[^a-zа-яё0-9-]/g, '').includes(p)));
        const idx = clean.findIndex(w => /^\d/.test(w));
        return idx !== -1 ? clean[idx].replace(/[.,;:)]+$/, '') : raw;
    };
    const isNdo = it => NDO_KEYS.some(k => `${state.groupCache.get(it.group_id)?.fullName || it.group_name || ''} ${state.roomMap.get(it.room_id) || ''}`.toLowerCase().includes(k));

    async function resolveGroups(gIds) {
        const miss = gIds.filter(id => id && !state.groupCache.has(id));
        for (let i = 0; i < miss.length; i += 50) {
            const data = await apiGet(`${getApiBase()}/api/ej/plan/teacher/v1/groups?group_ids=${miss.slice(i, i + 50).join(',')}&academic_year_id=${state.aid}&per_page=100`, 'journalw');
            (Array.isArray(data) ? data : (data?.groups || [])).forEach(g => {
                state.groupCache.set(g.id, { fullName: (g.name || g.class_unit_name || `Группа ${g.id}`).trim(), subjectName: g.subject_name || '—' });
            });
        }
    }

    function assignSlots(lessons) {
        const getMins = it => (Array.isArray(it.time) && it.time.length >= 2) ? it.time[0] * 60 + it.time[1] : null;
        const findBell = (m, tol) => (m === null || !state.parsedBells.length) ? null : state.parsedBells.reduce((acc, b) => {
            const diff = Math.abs(b.start - m);
            return (diff <= tol && (!acc || diff < acc.diff)) ? { b, diff } : acc;
        }, null)?.b;

        const reg = [], ndo = [], map = new Map(), regTimes = [];
        lessons.forEach(l => (isNdo(l) ? ndo : reg).push(l));

        reg.forEach(l => {
            const m = getMins(l), bell = findBell(m, 25);
            const slot = { slotNum: bell ? bell.num : (l.lesson_number || 1), timeStr: bell?.timeStr || (m ? `${pad(Math.floor(m / 60))}:${pad(m % 60)}` : '—') };
            map.set(l, slot);
            if (m !== null) regTimes.push({ mins: m, ...slot });
        });

        ndo.forEach(l => {
            const m = getMins(l);
            let slot = null;
            if (m !== null && regTimes.length) {
                const near = regTimes.reduce((acc, r) => {
                    const diff = Math.abs(r.mins - m);
                    return (diff <= 20 && (!acc || diff < acc.diff)) ? { r, diff } : acc;
                }, null)?.r;
                if (near) slot = { slotNum: near.slotNum, timeStr: near.timeStr };
            }
            if (!slot && m !== null) {
                const bell = findBell(m, 30);
                if (bell) slot = { slotNum: bell.num, timeStr: bell.timeStr };
            }
            map.set(l, slot || { slotNum: l.lesson_number || 1, timeStr: m ? `${pad(Math.floor(m / 60))}:${pad(m % 60)}` : '—' });
        });
        return map;
    }

    function getCardData(l, mode, curEntityName) {
        const meta = state.groupCache.get(l.group_id) || {};
        const fullGroup = meta.fullName || l.group?.name || l.group_name || `Группа ${l.group_id}`;
        const ndoFlag = isNdo(l);
        const rName = cleanRoom(state.roomMap.get(l.room_id) || l.room_id || l.room_name);
        const bld = state.roomBldMap.get(l.room_id) || l.building_name;
        const subName = meta.subjectName || l.subject_name || '—';

        if (mode === 'classes') {
            const tShort = formatFioShort(l.teacher_name);
            return { title: subName, subtitle: tShort !== '—' ? `👤 ${tShort}` : '', rName, bld, ndoFlag };
        }
        return { title: viewOpts.shortClasses ? extractClass(fullGroup, curEntityName, ndoFlag) : fullGroup, subtitle: subName, rName, bld, ndoFlag };
    }

    function toggleCalendar(wrapper, onSelect) {
        const old = wrapper.querySelector('#msh-np-cal-pop');
        if (old) return old.remove();

        const pop = document.createElement('div');
        pop.id = 'msh-np-cal-pop';
        pop.style.cssText = 'position:absolute;top:calc(100% + 6px);left:0;z-index:100000;background:#fff;border-radius:8px;box-shadow:0 10px 25px rgba(0,0,0,0.2);border:1px solid #cbd5e1;padding:12px;width:280px;box-sizing:border-box;font-family:inherit;';

        const render = () => {
            const y = state.calMonth.getFullYear(), m = state.calMonth.getMonth();
            const mNames = ["Январь", "Февраль", "Март", "Апрель", "Май", "Июнь", "Июль", "Август", "Сентябрь", "Октябрь", "Ноябрь", "Декабрь"];
            const start = new Date(y, m, 1);
            start.setDate(1 - ((start.getDay() || 7) - 1));

            let rows = '', cur = new Date(start);
            for (let w = 0; w < 6; w++) {
                const wStart = new Date(cur), wEnd = new Date(cur);
                wEnd.setDate(cur.getDate() + 6);
                const isSel = fmtDate(wStart) === state.selectedWeek.from;
                let days = '';
                for (let d = 0; d < 7; d++) {
                    days += `<td style="text-align:center;padding:6px 0;font-size:11.5px;color:${cur.getMonth() === m ? '#1e293b' : '#94a3b8'};user-select:none;">${cur.getDate()}</td>`;
                    cur.setDate(cur.getDate() + 1);
                }
                rows += `<tr class="msh-np-cal-r ${isSel ? 'sel' : ''}" data-f="${fmtDate(wStart)}" data-t="${fmtDate(wEnd)}">${days}</tr>`;
                if (cur.getMonth() !== m && w >= 3) break;
            }

            pop.innerHTML = `
                <style>.msh-cal-t{table-layout:fixed;width:100%;border-collapse:collapse;}.msh-np-cal-r{cursor:pointer;border-radius:4px;}.msh-np-cal-r:hover td{background:#e0f2fe!important;color:#0284c7!important;}.msh-np-cal-r.sel td{background:#dcfce7!important;color:#15803d!important;font-weight:bold;}</style>
                <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
                    <button id="msh-c-prev" style="background:none;border:none;cursor:pointer;font-weight:bold;color:#475569;padding:2px 6px;">◀</button>
                    <span style="font-weight:700;font-size:13px;color:#1e293b;">${mNames[m]} ${y}</span>
                    <button id="msh-c-next" style="background:none;border:none;cursor:pointer;font-weight:bold;color:#475569;padding:2px 6px;">▶</button>
                </div>
                <table class="msh-cal-t"><thead><tr style="color:#64748b;font-size:10px;font-weight:700;"><th>Пн</th><th>Вт</th><th>Ср</th><th>Чт</th><th>Пт</th><th>Сб</th><th>Вс</th></tr></thead><tbody>${rows}</tbody></table>
                <button id="msh-c-today" style="width:100%;margin-top:8px;padding:6px;background:#f8fafc;border:1px solid #cbd5e1;border-radius:6px;font-size:11px;font-weight:700;color:#334155;cursor:pointer;">📅 Выбрать текущую неделю</button>`;

            pop.querySelector('#msh-c-prev').onclick = e => { e.stopPropagation(); state.calMonth.setMonth(m - 1); render(); };
            pop.querySelector('#msh-c-next').onclick = e => { e.stopPropagation(); state.calMonth.setMonth(m + 1); render(); };
            pop.querySelector('#msh-c-today').onclick = e => { e.stopPropagation(); state.selectedWeek = getWeekRange(); pop.remove(); onSelect(state.selectedWeek); };
            pop.querySelectorAll('.msh-np-cal-r').forEach(r => r.onclick = e => {
                e.stopPropagation();
                state.selectedWeek = { from: r.dataset.f, to: r.dataset.t, label: `${fmtRu(parseDateObj(r.dataset.f))} — ${fmtRu(parseDateObj(r.dataset.t))}` };
                pop.remove(); onSelect(state.selectedWeek);
            });
        };
        render();
        wrapper.appendChild(pop);
        const onDoc = e => { if (!wrapper.contains(e.target)) { pop.remove(); document.removeEventListener('click', onDoc); } };
        setTimeout(() => document.addEventListener('click', onDoc), 50);
    }

    function openScheduleModal(mode = 'teachers') {
        state.selectedWeek = getWeekRange();
        state.calMonth = new Date(parseDateObj(state.selectedWeek.from));
        const isClasses = (mode === 'classes');
        const { ov, bodySlot } = openBaseModal(
            isClasses ? '📅 Расписание классов школы' : '📅 Расписание учителей школы',
            '1300px', '92vh',
            isClasses ? 'var(--mshhlpr-primary-gradient)' : 'linear-gradient(135deg,#0284c7,#0369a1)'
        );
        bodySlot.style.cssText = 'flex:1;overflow-y:auto;padding:16px 20px;background:#fff;';
        bodySlot.innerHTML = `<div style="display:flex;justify-content:center;align-items:center;height:200px;color:#2e7d32;font-weight:600;gap:10px;"><div class="mshhlpr-loader-icon">⏳</div><span>Загрузка каталогов школы...</span></div>`;

        preloadSchoolCatalogs().then(() => document.body.contains(ov) && renderScheduleView(bodySlot, mode));
    }

    function renderScheduleView(container, mode = 'teachers') {
        const isClasses = (mode === 'classes');
        const toggleHtml = (id, txt, chk) => `
            <div class="mshhlpr-universal-toggle-btn mshhlpr-compact-toggle msh-np-tgl" data-t="${id}" style="cursor:pointer!important;user-select:none!important;transform:none!important;">
                <span class="mshhlpr-universal-toggle-text" style="font-size:11px!important;pointer-events:none;">${txt}</span>
                <div class="mshhlpr-ios-switch mshhlpr-compact-switch" style="pointer-events:none;"><input type="checkbox" id="${id}" ${chk ? 'checked' : ''} style="pointer-events:none;"><span class="mshhlpr-ios-slider" style="pointer-events:none;"></span></div>
            </div>`;

        const counts = {};
        (isClasses ? state.classes : state.teachers).forEach(e => { if (e.buildingName) counts[e.buildingName] = (counts[e.buildingName] || 0) + 1; });
        const validB = [], emptyB = [];
        state.buildings.forEach(b => ((counts[b.name] || 0) > 0 ? validB : emptyB).push({ name: b.name, cnt: counts[b.name] || 0 }));
        const sortB = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true });
        validB.sort(sortB); emptyB.sort(sortB);

        const bldOpts = `<option value="all">Все корпуса</option>` +
            validB.map(b => `<option value="${b.name}">${b.name} (${b.cnt})</option>`).join('') +
            emptyB.map(b => `<option value="${b.name}" disabled style="color:#94a3b8;background:#f8fafc;">${b.name} (0)</option>`).join('');

        container.innerHTML = `
            <div style="display:flex;flex-direction:column;gap:12px;">
                <div style="display:flex;gap:8px;align-items:center;background:#f8fafc;padding:10px 14px;border-radius:8px;border:1px solid #e2e8f0;flex-wrap:wrap;">
                    <div style="display:flex;gap:6px;flex:1;min-width:420px;flex-wrap:wrap;">
                        <input type="text" id="msh-s-inp" placeholder="${isClasses ? '🔎 Класс (напр. 7-4)...' : '🔎 Поиск учителя...'}" class="mshhlpr-input" style="width:150px;height:32px;">
                        <select id="msh-b-sel" class="mshhlpr-select" style="width:160px;height:32px;font-weight:600;">${bldOpts}</select>
                        <select id="msh-target-sel" class="mshhlpr-select" style="flex:1;min-width:200px;height:32px;font-weight:600;"></select>
                    </div>
                    <div style="position:relative;display:inline-block;" id="msh-w-box">
                        <button id="msh-w-btn" class="mshhlpr-universal-toggle-btn mshhlpr-compact-toggle" style="background:#fff!important;border:1px solid #cbd5e1!important;color:#1e293b!important;height:32px;padding:0 10px;cursor:pointer;transform:none!important;">
                            <span class="mshhlpr-universal-toggle-text" id="msh-w-txt" style="color:#1e293b!important;">📅 ${state.selectedWeek.label}</span>
                        </button>
                    </div>
                    <button id="msh-run-btn" class="mshhlpr-universal-toggle-btn" style="height:32px;padding:0 16px;transform:none!important;background:${isClasses ? 'var(--mshhlpr-primary-gradient)' : 'linear-gradient(135deg,#0284c7,#0369a1)'}!important;"><span class="mshhlpr-universal-toggle-text">Показать</span></button>
                </div>
                <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;padding:0 2px;">
                    ${!isClasses ? toggleHtml('tgl-short', 'Сократить классы', viewOpts.shortClasses) : ''}
                    ${!isClasses ? toggleHtml('tgl-ndo', 'Скрыть НДО', viewOpts.hideNdo) : ''}
                    ${toggleHtml('tgl-bld', 'Показывать корпус', viewOpts.showBuilding)}
                </div>
                <div id="msh-res-div"><div style="text-align:center;color:#94a3b8;padding:40px;font-size:13px;">Выберите ${isClasses ? 'класс' : 'преподавателя'} в списке выше.</div></div>
            </div>`;

        const $ = s => container.querySelector(s);
        const [sInp, bSel, tSel, wBox, wBtn, wTxt, runBtn, resDiv] = [$('#msh-s-inp'), $('#msh-b-sel'), $('#msh-target-sel'), $('#msh-w-box'), $('#msh-w-btn'), $('#msh-w-txt'), $('#msh-run-btn'), $('#msh-res-div')];

        const updateOptions = () => {
            const q = sInp.value.trim().toLowerCase(), b = bSel.value;
            const list = (isClasses ? state.classes : state.teachers).filter(x => (isClasses ? x.name : x.fio).toLowerCase().includes(q) && (b === 'all' || x.buildingName === b));
            tSel.innerHTML = `<option value="">-- Выберите ${isClasses ? 'класс' : 'учителя'} (${list.length}) --</option>` +
                list.map(x => `<option value="${x.id}">${isClasses ? x.name : x.fio}${x.buildingName ? ` — [${x.buildingName}]` : ''}</option>`).join('');
            if (list.length === 1) { tSel.selectedIndex = 1; runBtn.click(); }
        };

        sInp.oninput = updateOptions;
        bSel.onchange = updateOptions;
        tSel.onchange = () => { if (tSel.value) runBtn.click(); };
        wBtn.onclick = e => {
            e.stopPropagation();
            toggleCalendar(wBox, sel => {
                wTxt.textContent = `📅 ${sel.label}`;
                if (tSel.value) runBtn.click();
            });
        };

        let currLessons = [], currEntityName = "";

        const openPrintView = (sortedSlots, grid, showDays, slotTimes) => {
            const maxNum = sortedSlots.length ? Math.max(...sortedSlots) : 0;
            const density = (maxNum <= 6) ? "density-spacious" : (maxNum >= 9 ? "density-compact" : "density-comfortable");
            const printRows = sortedSlots.map(sNum => {
                const tStr = slotTimes.get(sNum) || state.parsedBells.find(b => b.num === sNum)?.timeStr || '—';
                const cells = showDays.map(dNum => {
                    const lList = grid[sNum]?.[dNum] || [];
                    if (!lList.length) return `<td class="cell-empty"></td>`;
                    return `<td class="cell-lesson">${lList.map(l => {
                        const card = getCardData(l, mode, currEntityName);
                        return `<div class="lesson-wrapper"><div class="class-box"><span class="cabinet-name">каб. ${card.rName}</span><span class="class-name">${card.title}</span></div><div class="subject-name">${card.subtitle}</div>${viewOpts.showBuilding && card.bld ? `<div class="building-name">🏢 ${card.bld}</div>` : ''}</div>`;
                    }).join('<div class="lesson-separator"></div>')}</td>`;
                }).join('');
                return `<tr><td class="col-num">${sNum}</td><td class="col-time">${tStr}</td>${cells}</tr>`;
            }).join('');

            const html = `<!DOCTYPE html><html><head><meta charset="UTF-8"><meta name="color-scheme" content="light"><title>Расписание - ${currEntityName}</title>
            <style>
                @page{size:landscape;margin:6mm 8mm}body{font-family:Arial,sans-serif;color:#000;background:#fff;margin:0;box-sizing:border-box}
                .header{text-align:center;margin-bottom:12px;padding-top:8px;}h1{margin:0 0 6px;color:#2e7d32;font-size:22px;font-weight:700}
                .btn-print{background:#2e7d32;color:#fff;border:none;padding:8px 24px;cursor:pointer;border-radius:6px;font-size:14px;font-weight:700;}
                table{width:100%;border-collapse:collapse;text-align:center;table-layout:fixed;background:#fff;margin:0 auto}
                th,td{border:1px solid #000;vertical-align:middle;word-wrap:break-word;box-sizing:border-box;}th{background:#f0f0f0;font-weight:700;-webkit-print-color-adjust:exact;padding:6px 2px;}
                body.density-spacious{padding:12px}body.density-spacious td{padding:10px 4px}body.density-spacious .class-name{font-size:14px}
                body.density-comfortable{padding:8px}body.density-comfortable td{padding:6px 3px}body.density-comfortable .class-name{font-size:12.5px}
                body.density-compact{padding:4px}body.density-compact td{padding:4px 2px}body.density-compact .class-name{font-size:11px}
                .lesson-wrapper{display:block;width:100%;box-sizing:border-box;overflow:hidden;text-align:left;}
                .cabinet-name{float:right;margin-left:5px;margin-bottom:2px;font-size:9.5px;font-weight:700;color:#111;border:1px solid #777;padding:1px 3px;border-radius:3px;background:#f0f0f0;white-space:nowrap;-webkit-print-color-adjust:exact;}
                .class-name{font-weight:700;color:#000;line-height:1.2;word-break:break-word;display:inline;}
                .subject-name{clear:both;font-size:10px;color:#444;line-height:1.15;text-align:left;margin-top:2px;}
                .building-name{font-size:9px;color:#555;text-align:left;clear:both;}.lesson-separator{border-top:1px dashed #bbb;margin:3px 0;width:100%;clear:both;}
                .col-num{width:38px;font-weight:bold;}.col-time{width:90px;font-family:monospace;font-size:11px;font-weight:bold;}.cell-empty{background:#fafafa;}
                @media print{.btn-print,h1{display:none!important;}.header{margin-bottom:6px!important;}.header::after{content:"📅 Расписание: " attr(data-entity);font-size:18px;font-weight:700;display:block;text-align:center;color:#000;}}
            </style></head><body class="${density}">
                <div class="header" data-entity="${currEntityName}"><h1>📅 Расписание: ${currEntityName}</h1><button class="btn-print" onclick="window.print()">🖨️ Напечатать</button></div>
                <table><thead><tr><th class="col-num">№</th><th class="col-time">Время</th>${showDays.map(d => `<th>${DAYS_RU[d]}</th>`).join('')}</tr></thead><tbody>${printRows}</tbody></table>
            </body></html>`;

            const blobUrl = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }));
            const win = window.open(blobUrl, '_blank');
            if (win) setTimeout(() => URL.revokeObjectURL(blobUrl), 60000);
            else alert('Разрешите всплывающие окна для печати.');
        };

        const renderGrid = () => {
            if (!currLessons.length) return;
            const visible = currLessons.filter(l => !(!isClasses && viewOpts.hideNdo && isNdo(l)));
            if (!visible.length) {
                resDiv.innerHTML = `<div style="text-align:center;background:#fffbeb;border:1px solid #fef3c7;border-radius:8px;padding:25px;color:#b45309;font-weight:700;">Все занятия скрыты тумблером «Скрыть НДО».</div>`;
                return;
            }
            const slotMap = assignSlots(visible), grid = {}, activeDays = new Set([1, 2, 3, 4, 5]), slotTimes = new Map();
            visible.forEach(l => {
                const dNum = parseDateObj(l.date || l.iso_date || l.lesson?.date).getDay() || 7;
                if (dNum >= 6) activeDays.add(dNum);
                const info = slotMap.get(l) || { slotNum: 1, timeStr: '—' };
                ((grid[info.slotNum] = grid[info.slotNum] || {})[dNum] = grid[info.slotNum][dNum] || []).push(l);
                if (!slotTimes.has(info.slotNum) && info.timeStr !== '—') slotTimes.set(info.slotNum, info.timeStr);
            });

            const sortedSlots = Object.keys(grid).map(Number).sort((a, b) => a - b);
            const showDays = [1, 2, 3, 4, 5, 6, 7].filter(d => activeDays.has(d));

            const rows = sortedSlots.map(sNum => {
                const tStr = slotTimes.get(sNum) || state.parsedBells.find(b => b.num === sNum)?.timeStr || '—';
                const cells = showDays.map(dNum => {
                    const lList = grid[sNum]?.[dNum] || [];
                    if (!lList.length) return `<td style="border:1px solid #cbd5e1;background:#fafafa;"></td>`;
                    return `<td style="border:1px solid #cbd5e1;padding:4px;vertical-align:top;background:#fff;">${lList.map(l => {
                        const card = getCardData(l, mode, currEntityName);
                        return `<div style="background:#fff;border:1px solid ${card.ndoFlag ? '#fed7aa' : '#cbd5e1'};border-left:4px solid ${card.ndoFlag ? '#f97316' : (isClasses ? '#0284c7' : '#22c55e')};border-radius:6px;padding:6px 8px;display:block;margin-bottom:4px;box-shadow:0 1px 3px rgba(0,0,0,0.05);text-align:left;">
                            <div style="display:block;width:100%;">
                                <span style="float:right;margin-left:6px;margin-bottom:2px;font-size:10px;font-weight:700;color:${card.ndoFlag ? '#c2410c' : '#15803d'};background:${card.ndoFlag ? '#ffedd5' : '#dcfce7'};padding:1px 5px;border-radius:3px;white-space:nowrap;">каб. ${card.rName}</span>
                                <span style="font-weight:800;font-size:13px;color:#1e293b;line-height:1.25;display:inline;word-break:break-word;">${card.title}</span>
                            </div>
                            <div style="clear:both;font-size:11px;color:#64748b;line-height:1.2;margin-top:2px;">${card.subtitle}</div>
                            ${viewOpts.showBuilding ? `<div style="clear:both;font-size:9.5px;color:#475569;background:#f1f5f9;padding:1px 4px;border-radius:3px;width:fit-content;margin-top:2px;">🏢 ${card.bld || 'Корпус не указан'}</div>` : ''}
                        </div>`;
                    }).join('')}</td>`;
                }).join('');
                return `<tr><td style="border:1px solid #cbd5e1;text-align:center;font-weight:800;font-size:14px;background:#f8fafc;color:#1e293b;">${sNum}</td><td style="border:1px solid #cbd5e1;text-align:center;font-size:11px;font-family:monospace;font-weight:700;background:#f8fafc;color:#475569;white-space:nowrap;">${tStr}</td>${cells}</tr>`;
            }).join('');

            resDiv.innerHTML = `
                <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;flex-wrap:wrap;gap:8px;">
                    <div><span style="font-weight:800;font-size:15px;color:#1e293b;">📅 Расписание: <span style="color:#2e7d32;">${currEntityName}</span></span><span style="font-size:12px;color:#64748b;margin-left:8px;">(Уроков: <b>${visible.length}</b>)</span></div>
                    <button id="msh-print-btn" class="mshhlpr-universal-toggle-btn" style="height:30px;padding:0 12px;cursor:pointer;transform:none!important;"><span class="mshhlpr-universal-toggle-text">🖨️ Распечатать</span></button>
                </div>
                <div style="overflow-x:auto;background:#fff;border-radius:6px;">
                    <table style="width:100%;border-collapse:collapse;table-layout:fixed;font-size:12px;">
                        <thead><tr style="background:#f1f5f9;color:#334155;font-size:12.5px;"><th style="border:1px solid #cbd5e1;width:40px;padding:8px 4px;text-align:center;">№</th><th style="border:1px solid #cbd5e1;width:95px;padding:8px 4px;text-align:center;">Время</th>${showDays.map(d => `<th style="border:1px solid #cbd5e1;padding:8px;text-align:center;font-weight:700;">${DAYS_RU[d]}</th>`).join('')}</tr></thead>
                        <tbody>${rows}</tbody>
                    </table>
                </div>`;
            resDiv.querySelector('#msh-print-btn').onclick = () => openPrintView(sortedSlots, grid, showDays, slotTimes);
        };

        [['tgl-short', 'shortClasses'], ['tgl-ndo', 'hideNdo'], ['tgl-bld', 'showBuilding']].forEach(([id, key]) => {
            const wrap = container.querySelector(`.msh-np-tgl[data-t="${id}"]`), inp = container.querySelector(`#${id}`);
            if (wrap && inp) wrap.onclick = e => { e.stopPropagation(); inp.checked = !inp.checked; viewOpts[key] = inp.checked; renderGrid(); };
        });

        runBtn.onclick = async () => {
            const selId = tSel.value;
            if (!selId) return alert(isClasses ? 'Выберите класс.' : 'Выберите учителя.');
            currEntityName = isClasses
                ? (state.classes.find(c => String(c.id) === String(selId))?.name || `Класс #${selId}`)
                : (state.teachers.find(t => String(t.id) === String(selId))?.fio || `Учитель #${selId}`);

            activeAbort?.abort();
            activeAbort = new AbortController();
            const signal = activeAbort.signal;

            resDiv.innerHTML = `<div style="text-align:center;padding:30px;"><div class="mshhlpr-loader-icon">⏳</div><div>Запрос расписания: ${currEntityName}...</div></div>`;

            try {
                const qParam = isClasses ? `class_unit_id=${selId}` : `teacher_id=${selId}`;
                const raw = await apiGet(`${getApiBase()}/api/ej/plan/teacher/v1/schedule_items?academic_year_id=${state.aid}&${qParam}&from=${state.selectedWeek.from}&to=${state.selectedWeek.to}&with_lesson_info=true&with_rooms_info=true&page=1&per_page=400&original=true`, 'journalw', signal, 5000);
                if (signal.aborted) return;
                currLessons = Array.isArray(raw) ? raw : (raw?.schedule_items || []);

                if (!currLessons.length) {
                    resDiv.innerHTML = `<div style="text-align:center;background:#fffbeb;border:1px solid #fef3c7;border-radius:8px;padding:25px;color:#b45309;"><div style="font-size:15px;font-weight:700;">Уроков не найдено</div><div style="font-size:12.5px;margin-top:4px;">В базе нет уроков для <b>${currEntityName}</b> на выбранную неделю.</div></div>`;
                    return;
                }
                await resolveGroups([...new Set(currLessons.map(l => l.group_id).filter(Boolean))]);
                if (!signal.aborted) renderGrid();
            } catch (e) {
                if (e.name !== 'AbortError') resDiv.innerHTML = `<div style="padding:25px;text-align:center;color:#dc2626;">Ошибка загрузки расписания.</div>`;
            }
        };

        updateOptions();
    }


    // =========================================================================
    // 5. МОДУЛЬ «ОЦЕНКИ И АНАЛИТИКА» (Marks Analytics)
    // =========================================================================

    let marksSessionRequests = 0;
    const MARKS_CACHE_VERSION = 2;
    const sups = { '1': '', '2': '²', '3': '³', '4': '⁴', '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹' };
    const getSup = w => sups[String(w)] ?? `^${w}`;

    const getMarkColor = avg => {
        if (avg === null || isNaN(avg)) return { bg: '#f1f5f9', color: '#64748b', border: '#e2e8f0', text: '—' };
        if (avg >= 4.5) return { bg: '#dcfce7', color: '#15803d', border: '#bbf7d0', text: avg.toFixed(2) };
        if (avg >= 3.5) return { bg: '#e0f2fe', color: '#0369a1', border: '#bae6fd', text: avg.toFixed(2) };
        if (avg >= 2.5) return { bg: '#fef3c7', color: '#b45309', border: '#fde68a', text: avg.toFixed(2) };
        return { bg: '#fee2e2', color: '#b91c1c', border: '#fecaca', text: avg.toFixed(2) };
    };

    const calcExpectedMark = avg => {
        if (avg === null || isNaN(avg)) return null;
        return avg <= 2.5 ? 2 : avg <= 3.5 ? 3 : avg <= 4.5 ? 4 : 5;
    };

    /** Преобразует DD.MM.YYYY / YYYY-MM-DD / [Y,M,D] в YYYY-MM-DD */
    function normalizeIsoDate(raw) {
        if (!raw) return '';
        if (Array.isArray(raw) && raw.length >= 3) {
            return `${raw[0]}-${pad(raw[1])}-${pad(raw[2])}`;
        }
        const s = String(raw).trim();
        const isoM = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
        if (isoM) return `${isoM[1]}-${isoM[2]}-${isoM[3]}`;
        const ruM = s.match(/^(\d{2})\.(\d{2})\.(\d{4})/);
        if (ruM) return `${ruM[3]}-${ruM[2]}-${ruM[1]}`;
        return '';
    }

    function fmtIsoRu(iso) {
        if (!iso || iso.length < 10) return '';
        return `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`;
    }

    function detectPeriodMeta(periods, scheduleName = '') {
        const allText = `${scheduleName} ${(periods || []).map(p => p.rawName || p.name || '').join(' ')}`.toLowerCase();
        if (allText.includes('четверт') || periods.length === 4) {
            return { kind: 'quarter', singular: 'четверть', short: 'ч.', genitive: 'за четверть' };
        }
        if (allText.includes('полугод') || periods.length === 2) {
            return { kind: 'halfyear', singular: 'полугодие', short: 'п/г', genitive: 'за полугодие' };
        }
        if (allText.includes('модул')) {
            return { kind: 'module', singular: 'модуль', short: 'мод.', genitive: 'за модуль' };
        }
        return { kind: 'trimester', singular: 'триместр', short: 'тр.', genitive: 'за триместр' };
    }

    function parseAttestationPeriods(raw) {
        if (!raw) return null;
        const rawList = Array.isArray(raw) ? raw : (raw.periods || raw.attestation_periods || []);
        if (!Array.isArray(rawList) || !rawList.length) return null;

        const scheduleName = String(raw.name || '');
        const parsed = [];
        rawList.forEach(p => {
            if (!p || p.deleted_at) return;
            const rawName = String(p.name || p.title || '').trim();
            const lowName = rawName.toLowerCase();
            if (p.is_vacation || lowName.includes('каникул')) return;
            if (p.is_year || /^(учебный\s+)?год$/i.test(lowName)) return;

            const startDate = normalizeIsoDate(p.begin_date || p.start_date || p.start_at);
            const endDate = normalizeIsoDate(p.end_date || p.finish_date || p.stop_at);
            const numMatch = rawName.match(/\d+/);
            const num = Number(p.number ?? p.ordinal ?? (numMatch ? numMatch[0] : 0)) || null;

            parsed.push({
                id: p.id ?? null,
                number: num,
                rawName,
                startDate,
                endDate
            });
        });

        parsed.sort((a, b) => {
            if (a.startDate && b.startDate && a.startDate !== b.startDate) return a.startDate.localeCompare(b.startDate);
            return (a.number || 0) - (b.number || 0);
        });

        if (!parsed.length) return null;
        const meta = detectPeriodMeta(parsed, scheduleName);
        const periods = parsed.map((p, idx) => {
            const number = idx + 1;
            return {
                ...p,
                number,
                name: p.rawName || `${number} ${meta.singular}`,
                shortName: `${number} ${meta.short}`
            };
        });

        return { periods, periodMeta: meta, isFallback: false };
    }

    function buildFallbackPeriods(marks = []) {
        let startYear = null;
        const dates = marks.map(m => normalizeIsoDate(m.date)).filter(Boolean).sort();
        if (dates.length) {
            const firstY = parseInt(dates[0].slice(0, 4), 10);
            const firstM = parseInt(dates[0].slice(5, 7), 10);
            startYear = firstM >= 8 ? firstY : firstY - 1;
        } else {
            const now = new Date();
            startYear = now.getMonth() >= 8 ? now.getFullYear() : now.getFullYear() - 1;
        }
        const nextY = startYear + 1;
        const febEnd = ((nextY % 4 === 0 && nextY % 100 !== 0) || nextY % 400 === 0) ? '29' : '28';
        const meta = { kind: 'trimester', singular: 'триместр', short: 'тр.', genitive: 'за триместр' };

        return {
            periodMeta: meta,
            isFallback: true,
            periods: [
                { id: null, number: 1, name: '1 триместр', shortName: '1 тр.', startDate: `${startYear}-09-01`, endDate: `${startYear}-11-30` },
                { id: null, number: 2, name: '2 триместр', shortName: '2 тр.', startDate: `${startYear}-12-01`, endDate: `${nextY}-02-${febEnd}` },
                { id: null, number: 3, name: '3 триместр', shortName: '3 тр.', startDate: `${nextY}-03-01`, endDate: `${nextY}-05-31` }
            ]
        };
    }

    function matchDateToPeriod(isoDate, periods) {
        if (!isoDate || !periods || !periods.length) return null;
        for (const p of periods) {
            if (p.startDate && p.endDate && isoDate >= p.startDate && isoDate <= p.endDate) return p;
        }
        // Если дата попала в каникулы между периодами — относим к только что завершившемуся периоду
        for (let i = periods.length - 1; i >= 0; i--) {
            if (periods[i].startDate && isoDate >= periods[i].startDate) return periods[i];
        }
        return periods[0];
    }

    function matchMarkToPeriod(mark, periods) {
        if (!periods || !periods.length) return null;
        const pId = mark.attestation_period_id ?? mark.study_period_id ?? mark.period_id ?? null;
        if (pId !== null) {
            const byId = periods.find(p => p.id !== null && String(p.id) === String(pId));
            if (byId) return byId;
        }
        const iso = normalizeIsoDate(mark.date || mark.lesson_date || mark.created_at);
        return matchDateToPeriod(iso, periods);
    }

    function detectActivePeriodNum(periods, marks = []) {
        if (!periods || !periods.length) return 'all';
        const todayIso = fmtDate(new Date());
        const exact = periods.find(p => p.startDate && p.endDate && todayIso >= p.startDate && todayIso <= p.endDate);
        if (exact) return String(exact.number);

        for (let i = periods.length - 1; i >= 0; i--) {
            if (periods[i].startDate && todayIso >= periods[i].startDate) return String(periods[i].number);
        }

        if (marks.length) {
            const usedNums = marks.map(m => matchMarkToPeriod(m, periods)?.number).filter(Boolean);
            if (usedNums.length) return String(Math.max(...usedNums));
        }
        return String(periods[0].number);
    }

    function extractFinalMarkValue(fm) {
        if (!fm) return null;
        if (fm.manual_value !== null && fm.manual_value !== undefined && String(fm.manual_value).trim() !== '') {
            return String(fm.manual_value).trim();
        }
        if (fm.value !== null && fm.value !== undefined && String(fm.value).trim() !== '') {
            return String(fm.value).trim();
        }
        if (fm.no_mark === true || fm.attested === false || fm.academic_debt === true) {
            return 'н/а';
        }
        return null;
    }

    function classifyFinalMark(fm, periods) {
        if (!fm || fm.deleted_at || fm.deleted_by || fm.is_deleted || fm.eliminated) return null;
        const val = extractFinalMarkValue(fm);
        if (!val) return null;

        const rawType = String(fm.mark_type || fm.final_mark_type || fm.type || '').toLowerCase();

        if (fm.is_exam || rawType.includes('exam')) {
            return { kind: 'exam', periodNum: null, value: val };
        }
        if (fm.is_final_attestation || rawType.includes('attestation') || rawType === 'final') {
            return { kind: 'attestation', periodNum: null, value: val };
        }
        if (fm.is_year_mark || fm.year_mark || rawType.includes('year')) {
            return { kind: 'year', periodNum: null, value: val };
        }

        const pId = fm.attestation_period_id ?? fm.period_id ?? null;
        if (pId !== null && periods?.length) {
            const byId = periods.find(p => p.id !== null && String(p.id) === String(pId));
            if (byId) return { kind: 'period', periodNum: byId.number, periodId: byId.id, value: val };
        }

        const dIso = normalizeIsoDate(fm.updated_at || fm.created_at);
        if (dIso && periods?.length) {
            const matched = matchDateToPeriod(dIso, periods);
            if (matched) return { kind: 'period', periodNum: matched.number, periodId: matched.id, value: val };
        }

        return null;
    }

    function renderFinalMarkBadge(val, expectedVal = null, periodLabel = '', compact = false) {
        const sizeStyle = compact
            ? 'min-width:22px;height:22px;font-size:11.5px;padding:0 4px;'
            : 'min-width:28px;height:24px;font-size:12.5px;padding:0 7px;';
        if (val !== null && val !== undefined && String(val).trim() !== '') {
            const vStr = String(val).trim();
            const num = parseInt(vStr, 10);
            let bg = '#f3e8ff', color = '#6d28d9', border = '#a855f7';
            if (num === 5) { bg = '#dcfce7'; color = '#15803d'; border = '#22c55e'; }
            else if (num === 4) { bg = '#dbeafe'; color = '#1d4ed8'; border = '#3b82f6'; }
            else if (num === 3) { bg = '#ffedd5'; color = '#c2410c'; border = '#f59e0b'; }
            else if (num === 2 || num === 1 || /н\/?а/i.test(vStr)) { bg = '#fee2e2'; color = '#b91c1c'; border = '#ef4444'; }

            const diffHint = (expectedVal !== null && !isNaN(num) && num !== expectedVal)
                ? `\nРасчёт по текущему ср. баллу: ${expectedVal}`
                : '';
            const tip = `Официальная оценка (${periodLabel || 'итог'}): ${vStr}${diffHint}`;
            return `<span class="msh-final-pill" title="${tip}" style="${sizeStyle}background:${bg};color:${color};border:2px solid ${border};">${vStr}</span>`;
        }
        if (expectedVal !== null && expectedVal !== undefined) {
            const tip = `Итоговая оценка (${periodLabel || 'период'}) ещё не выставлена.\nПрогноз по текущему среднему баллу: ${expectedVal}`;
            return `<span class="msh-final-pill-est" title="${tip}" style="${compact ? 'min-width:24px;height:20px;font-size:10.5px;padding:0 3px;' : ''}">≈${expectedVal}</span>`;
        }
        return `<span style="color:#cbd5e1;font-weight:600;">—</span>`;
    }

    /** Вызов API с подсчетом запросов для сессии аналитики */
    async function marksApiGet(url, sub = 'journalw', signal = null) {
        marksSessionRequests++;
        return await apiGet(url, sub, signal);
    }

    /** Загрузка аттестационных периодов (триместры / четверти / полугодия) с кэшированием в RAM */
    async function fetchAttestationPeriodsSchedule(apsId, psId = null, signal = null) {
        if (apsId) {
            const cacheKey = `aps_${apsId}`;
            if (state.periodsScheduleCache.has(cacheKey)) {
                return state.periodsScheduleCache.get(cacheKey);
            }
            const raw = await marksApiGet(`${getApiBase()}/api/ej/core/teacher/v1/attestation_periods_schedules/${apsId}`, 'journalw', signal);
            const parsed = parseAttestationPeriods(raw);
            if (parsed && parsed.periods.length) {
                state.periodsScheduleCache.set(cacheKey, parsed);
                return parsed;
            }
        }
        if (psId) {
            const cacheKey = `ps_${psId}`;
            if (state.periodsScheduleCache.has(cacheKey)) {
                return state.periodsScheduleCache.get(cacheKey);
            }
            const raw = await marksApiGet(`${getApiBase()}/api/ej/core/teacher/v1/periods_schedules/${psId}`, 'journalw', signal);
            const parsed = parseAttestationPeriods(raw);
            if (parsed && parsed.periods.length) {
                state.periodsScheduleCache.set(cacheKey, parsed);
                return parsed;
            }
        }
        return null;
    }

    /** Загрузка итоговых оценок по списку student_profile_ids (работает и для своих, и для чужих классов) */
    async function fetchClassFinalMarksByStudents(studentIds, signal = null) {
        if (!studentIds || !studentIds.length) return [];
        const idSet = new Set(studentIds.map(Number));
        const allFinals = [];
        // Чанки по 40 учеников: ~40 * 18 * 4 <= 3000 записей, но с пагинацией per_page=1000 гарантированно заберём всё
        for (let i = 0; i < studentIds.length; i += 40) {
            const chunk = studentIds.slice(i, i + 40);
            let page = 1;
            while (true) {
                if (signal?.aborted) return allFinals;
                const url = `${getApiBase()}/api/ej/core/teacher/v1/final_marks?student_profile_ids=${chunk.join(',')}&academic_year_id=${state.aid}&per_page=1000&page=${page}`;
                const raw = await marksApiGet(url, 'journalw', signal);
                const arr = Array.isArray(raw) ? raw : (raw?.final_marks || []);
                if (!arr.length) break;
                arr.forEach(fm => {
                    if (!fm || fm.deleted_at || fm.eliminated) return;
                    if (!idSet.has(Number(fm.student_profile_id))) return;
                    if (fm.academic_year_id && String(fm.academic_year_id) !== String(state.aid)) return;
                    allFinals.push(fm);
                });
                if (arr.length < 1000) break;
                page++;
                await sleep(80);
            }
        }
        return allFinals;
    }

    /** Загрузка и кэширование полных данных об успеваемости класса (периоды + текущие + итоговые) */
    async function loadClassAnalyticsData(clsObj, forceRefresh = false, onProgress = null, signal = null) {
        const cid = clsObj.id;
        if (!forceRefresh) {
            const mem = state.marksCache.get(cid);
            if (mem && mem.cacheVersion === MARKS_CACHE_VERSION) return mem;
            const k = `mesh_marks_cache_${cid}`;
            const disk = await new Promise(r => chrome.storage.local.get(k, res => r(res[k] || null)));
            if (disk && disk.cacheVersion === MARKS_CACHE_VERSION) {
                state.marksCache.set(cid, disk);
                return disk;
            }
        }

        onProgress?.(10, 'Расписание уроков класса...');
        const now = new Date();
        const dFrom = new Date(now); dFrom.setDate(now.getDate() - ((now.getDay() || 7) - 1));
        const dTo = new Date(dFrom); dTo.setDate(dFrom.getDate() + 13);
        const fmt = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

        const schUrl = `${getApiBase()}/api/ej/plan/teacher/v1/schedule_items?academic_year_id=${state.aid}&class_unit_id=${cid}&from=${fmt(dFrom)}&to=${fmt(dTo)}&original=true&per_page=300`;
        const schRaw = await marksApiGet(schUrl, 'journalw', signal);
        const schList = Array.isArray(schRaw) ? schRaw : (schRaw?.schedule_items || []);

        const allGroupIds = [...new Set(schList.map(x => x.group_id).filter(Boolean))];
        const groupTeacherMap = {};
        schList.forEach(it => {
            if (it.group_id && it.teacher_name && (!it.replaced || !groupTeacherMap[it.group_id])) {
                groupTeacherMap[it.group_id] = formatFioShort(it.teacher_name);
            }
        });

        onProgress?.(25, 'Каталог официальных предметов и периодов...');
        const groupSubjectMap = {};
        const groupSubjectIdMap = {};
        const subjectIdToName = {};
        const groupStudentsMap = {};
        const groupNameMap = {};
        const apsIdCounts = new Map();
        const psIdCounts = new Map();
        const allStudentIds = new Set();

        for (let i = 0; i < allGroupIds.length; i += 50) {
            if (signal?.aborted) return null;
            const chunk = allGroupIds.slice(i, i + 50);
            const gUrl = `${getApiBase()}/api/ej/plan/teacher/v1/groups?group_ids=${chunk.join(',')}&academic_year_id=${state.aid}&with_periods_schedule_id=true&per_page=100`;
            const gRaw = await marksApiGet(gUrl, 'journalw', signal);
            const gList = Array.isArray(gRaw) ? gRaw : (gRaw?.groups || []);
            gList.forEach(g => {
                const subName = g.subject_name || g.name;
                groupSubjectMap[g.id] = subName;
                if (g.subject_id) {
                    groupSubjectIdMap[g.id] = g.subject_id;
                    if (subName) subjectIdToName[g.subject_id] = subName;
                }
                groupNameMap[g.id] = g.name || g.short_name || '';
                const sIds = (g.student_ids || []).map(Number);
                groupStudentsMap[g.id] = sIds;
                sIds.forEach(sid => allStudentIds.add(sid));

                if (g.attestation_periods_schedule_id) {
                    const key = String(g.attestation_periods_schedule_id);
                    apsIdCounts.set(key, (apsIdCounts.get(key) || 0) + 1);
                }
                if (g.periods_schedule_id) {
                    const key = String(g.periods_schedule_id);
                    psIdCounts.set(key, (psIdCounts.get(key) || 0) + 1);
                }

                if (!groupTeacherMap[g.id]) {
                    const tName = g.teacher_name
                        || (g.teachers?.[0]?.name ? `${g.teachers[0].last_name || ''} ${g.teachers[0].first_name || ''} ${g.teachers[0].middle_name || ''}`.trim() : null)
                        || (g.teachers?.[0]?.fio)
                        || (g.teacher_id && state.teacherMap.get(g.teacher_id))
                        || (g.teacher_ids?.[0] && state.teacherMap.get(g.teacher_ids[0]));
                    if (tName) groupTeacherMap[g.id] = formatFioShort(tName);
                }
            });
        }

        onProgress?.(40, 'Загрузка расписания триместров / четвертей...');
        const pickMostFrequent = map => {
            let bestId = null, maxCnt = 0;
            map.forEach((cnt, id) => { if (cnt > maxCnt) { maxCnt = cnt; bestId = id; } });
            return bestId;
        };
        const primaryApsId = pickMostFrequent(apsIdCounts);
        const primaryPsId = pickMostFrequent(psIdCounts);
        let periodData = await fetchAttestationPeriodsSchedule(primaryApsId, primaryPsId, signal);

        onProgress?.(55, 'Сверка списка учеников класса...');
        const sIdArr = Array.from(allStudentIds);
        const pupilsMap = {};
        for (let i = 0; i < sIdArr.length; i += 60) {
            if (signal?.aborted) return null;
            const chunk = sIdArr.slice(i, i + 60);
            const nRes = await marksApiGet(`${getApiBase()}/api/ej/core/teacher/v1/split_chat/get_profile_full_name?profile_ids=${chunk.join(',')}`, 'teacherweb', signal).catch(() => []);
            (Array.isArray(nRes) ? nRes : []).forEach(p => {
                pupilsMap[p.id || p.profile_id] = p.full_name || `${p.last_name} ${p.first_name}`;
            });
        }
        const studentsList = sIdArr.map(id => ({
            id,
            name: pupilsMap[id] || `Ученик ID ${id}`
        })).sort((a, b) => a.name.localeCompare(b.name, 'ru'));

        onProgress?.(70, 'Загрузка текущих оценок класса...');
        let allClassMarks = [];
        if (allGroupIds.length) {
            let page = 1;
            while (true) {
                if (signal?.aborted) return null;
                const mUrl = `${getApiBase()}/api/ej/core/teacher/v1/marks?group_ids=${allGroupIds.join(',')}&per_page=1000&page=${page}`;
                const mRaw = await marksApiGet(mUrl, 'journalw', signal);
                if (!Array.isArray(mRaw) || mRaw.length === 0) break;
                allClassMarks = allClassMarks.concat(mRaw.filter(m => !m.deleted_by && !m.deleted_at));
                if (mRaw.length < 1000) break;
                page++;
                await sleep(150);
            }
        }

        onProgress?.(86, 'Загрузка итоговых оценок за периоды...');
        const allFinalMarks = await fetchClassFinalMarksByStudents(sIdArr, signal);

        if (!periodData || !periodData.periods?.length) {
            periodData = buildFallbackPeriods(allClassMarks);
        }

        // Дополнительный поиск учителей по создателям выставленных оценок
        allGroupIds.forEach(gid => {
            if (!groupTeacherMap[gid] || groupTeacherMap[gid] === '—') {
                const markWithCreator = allClassMarks.find(m => String(m.group_id) === String(gid) && (m.teacher_id || m.created_by) && state.teacherMap.has(Number(m.teacher_id || m.created_by)));
                if (markWithCreator) {
                    groupTeacherMap[gid] = formatFioShort(state.teacherMap.get(Number(markWithCreator.teacher_id || markWithCreator.created_by)));
                }
            }
        });

        const cacheData = {
            cacheVersion: MARKS_CACHE_VERSION,
            classUnitId: cid,
            className: clsObj.name || `Класс ${cid}`,
            mentorName: clsObj.mentorName || '—',
            buildingName: clsObj.buildingName || '',
            updatedAt: new Date().toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }),
            allGroupIds,
            groupSubjects: groupSubjectMap,
            groupSubjectIds: groupSubjectIdMap,
            subjectIdToName,
            groupTeachers: groupTeacherMap,
            groupStudents: groupStudentsMap,
            groupNames: groupNameMap,
            periods: periodData.periods,
            periodMeta: periodData.periodMeta,
            periodsIsFallback: !!periodData.isFallback,
            students: studentsList,
            marks: allClassMarks,
            finalMarks: allFinalMarks
        };

        state.marksCache.set(cid, cacheData);
        chrome.storage.local.set({ [`mesh_marks_cache_${cid}`]: cacheData });
        return cacheData;
    }

    /** Полная аналитика по классу в разрезе выбранного периода (триместр/четверть или весь год) */
    function processClassAnalytics(data, periodFilter = 'all') {
        const { students, marks, groupSubjects, groupTeachers, allGroupIds } = data;
        const groupStudents = data.groupStudents || {};
        const groupSubjectIds = data.groupSubjectIds || {};
        const groupNames = data.groupNames || {};
        const subjectIdToName = data.subjectIdToName || {};
        const periods = data.periods || [];
        const periodMeta = data.periodMeta || { kind: 'trimester', singular: 'триместр', short: 'тр.', genitive: 'за триместр' };
        const finalMarksRaw = data.finalMarks || [];

        const selectedPeriodObj = (periodFilter && periodFilter !== 'all')
            ? (periods.find(p => String(p.number) === String(periodFilter)) || null)
            : null;
        const isAllYear = !selectedPeriodObj;

        // Фильтрация текущих оценок строго по выбранному периоду
        const periodMarks = isAllYear
            ? marks
            : marks.filter(m => {
                const matched = matchMarkToPeriod(m, periods);
                return matched && Number(matched.number) === Number(selectedPeriodObj.number);
            });

        // Предметы ВСЕГДА упорядочены строго по алфавиту
        const subjectOrder = [];
        const seenSubj = new Set();
        allGroupIds.forEach(gid => {
            const sName = groupSubjects[gid] || `Группа ${gid}`;
            if (!seenSubj.has(sName)) {
                seenSubj.add(sName);
                subjectOrder.push(sName);
            }
        });
        subjectOrder.sort((a, b) => a.localeCompare(b, 'ru'));

        // Индексация итоговых оценок: studentId -> subjectName -> { byPeriod, year, exam, attestation }
        const finalIndex = new Map();
        const subjectFinalStudents = new Map(); // subjectId -> Set(studentId) для выбранного периода
        let hasAnyExam = false;
        let hasAnyAttestation = false;

        const sortedFinals = [...finalMarksRaw].sort((a, b) => {
            const ta = normalizeIsoDate(a.updated_at || a.created_at);
            const tb = normalizeIsoDate(b.updated_at || b.created_at);
            if (ta !== tb) return ta.localeCompare(tb);
            return (Number(a.id) || 0) - (Number(b.id) || 0);
        });

        sortedFinals.forEach(fm => {
            const cls = classifyFinalMark(fm, periods);
            if (!cls) return;
            const sId = String(fm.student_profile_id ?? '');
            if (!sId) return;
            const subId = fm.subject_id ? String(fm.subject_id) : '';
            const subName = (subId && subjectIdToName[subId]) || fm.subject_name || null;
            if (!subName) return;

            if (!finalIndex.has(sId)) finalIndex.set(sId, {});
            const stFinals = finalIndex.get(sId);
            if (!stFinals[subName]) {
                stFinals[subName] = { byPeriod: {}, year: null, exam: null, attestation: null };
            }

            if (cls.kind === 'period' && cls.periodNum) {
                stFinals[subName].byPeriod[cls.periodNum] = cls.value;
            } else if (cls.kind === 'year') {
                stFinals[subName].year = cls.value;
            } else if (cls.kind === 'exam') {
                stFinals[subName].exam = cls.value;
                hasAnyExam = true;
            } else if (cls.kind === 'attestation') {
                stFinals[subName].attestation = cls.value;
                hasAnyAttestation = true;
            }

            if (subId) {
                const matchesSelected = isAllYear
                    ? (cls.kind === 'year' || cls.kind === 'attestation')
                    : (cls.kind === 'period' && Number(cls.periodNum) === Number(selectedPeriodObj.number));
                if (matchesSelected) {
                    if (!subjectFinalStudents.has(subId)) subjectFinalStudents.set(subId, new Set());
                    subjectFinalStudents.get(subId).add(Number(sId));
                }
            }
        });

        const studentStats = students.map(st => {
            const sIdStr = String(st.id);
            const myMarks = periodMarks.filter(m => String(m.student_profile_id) === sIdStr);
            const myFinals = finalIndex.get(sIdStr) || {};

            const subjects = {};
            subjectOrder.forEach(sub => {
                const sf = myFinals[sub] || { byPeriod: {}, year: null, exam: null, attestation: null };
                const activeFinal = isAllYear
                    ? (sf.attestation || sf.year || null)
                    : (sf.byPeriod[selectedPeriodObj.number] || null);
                subjects[sub] = {
                    marks: [], avg: null, expectedFinal: null,
                    finalMark: activeFinal,
                    finalsByPeriod: sf.byPeriod,
                    yearMark: sf.year,
                    examMark: sf.exam,
                    attestationMark: sf.attestation,
                    hasAnyFinal: Boolean(activeFinal || sf.year || sf.exam || sf.attestation || Object.keys(sf.byPeriod).length),
                    teacher: '—', count: 0, str: '—'
                };
            });

            myMarks.forEach(m => {
                const gid = String(m.group_id);
                const sName = groupSubjects[gid] || `Группа ${gid}`;
                const tName = groupTeachers[gid] || '—';

                if (!subjects[sName]) {
                    const sf = myFinals[sName] || { byPeriod: {}, year: null, exam: null, attestation: null };
                    const activeFinal = isAllYear ? (sf.attestation || sf.year || null) : (sf.byPeriod[selectedPeriodObj.number] || null);
                    subjects[sName] = {
                        marks: [], avg: null, expectedFinal: null,
                        finalMark: activeFinal,
                        finalsByPeriod: sf.byPeriod,
                        yearMark: sf.year,
                        examMark: sf.exam,
                        attestationMark: sf.attestation,
                        hasAnyFinal: Boolean(activeFinal || sf.year || sf.exam || sf.attestation || Object.keys(sf.byPeriod).length),
                        teacher: tName, count: 0, str: '—'
                    };
                }
                subjects[sName].marks.push(m);
                if (subjects[sName].teacher === '—' && tName !== '—') subjects[sName].teacher = tName;
            });

            allGroupIds.forEach(gid => {
                const sName = groupSubjects[gid];
                if (subjects[sName] && subjects[sName].teacher === '—' && groupTeachers[gid]) {
                    const gStus = groupStudents[gid];
                    if (!gStus || gStus.includes(Number(st.id))) {
                        subjects[sName].teacher = groupTeachers[gid];
                    }
                }
            });

            let sumAvg = 0, avgCount = 0;
            let dvoiki = 0, troiki = 0, chetverki = 0, pyaterki = 0;
            const badSubjects = [];
            const troikiSubjects = [];
            const chetverkiSubjects = [];

            Object.entries(subjects).forEach(([sName, sData]) => {
                if (sData.marks.length) {
                    // Хронологическая сортировка оценок (с учётом DD.MM.YYYY)
                    sData.marks.sort((a, b) => normalizeIsoDate(a.date).localeCompare(normalizeIsoDate(b.date)));

                    const num = sData.marks.filter(x => !isNaN(parseInt(x.name, 10)));
                    let sWeighted = 0, sW = 0;
                    num.forEach(x => {
                        const v = parseInt(x.name, 10), w = Number(x.weight) || 1;
                        sWeighted += v * w; sW += w;
                    });

                    if (sW > 0) {
                        const avg = sWeighted / sW;
                        sData.avg = avg;
                        sData.expectedFinal = calcExpectedMark(avg);
                        sData.count = sData.marks.length;
                        sData.str = sData.marks.map(x => `${x.name}${getSup(x.weight || 1)}`).join(' ');
                    }
                } else if (isAllYear) {
                    const pVals = Object.values(sData.finalsByPeriod || {}).map(v => parseInt(v, 10)).filter(n => !isNaN(n));
                    if (pVals.length) {
                        const pAvg = pVals.reduce((a, b) => a + b, 0) / pVals.length;
                        sData.expectedFinal = calcExpectedMark(pAvg);
                    }
                }

                const officialNum = sData.finalMark !== null ? parseInt(sData.finalMark, 10) : NaN;
                if (sData.avg !== null) {
                    sumAvg += sData.avg;
                    avgCount++;
                } else if (!isNaN(officialNum)) {
                    sumAvg += officialNum;
                    avgCount++;
                }

                const gradeNum = !isNaN(officialNum)
                    ? officialNum
                    : (sData.avg !== null ? (sData.avg >= 4.5 ? 5 : sData.avg >= 3.5 ? 4 : sData.avg >= 2.5 ? 3 : 2) : null);

                if (gradeNum === 5) {
                    pyaterki++;
                } else if (gradeNum === 4) {
                    chetverki++;
                    chetverkiSubjects.push(sName);
                } else if (gradeNum === 3) {
                    troiki++;
                    troikiSubjects.push(sName);
                } else if (gradeNum !== null && gradeNum <= 2) {
                    dvoiki++;
                    badSubjects.push(sName);
                }
            });

            const gpa = avgCount > 0 ? sumAvg / avgCount : null;

            let category = 'regular', badgeText = 'Обычный', badgeClass = 'badge-regular';
            if (dvoiki > 0) {
                category = 'risk';
                badgeText = `🚨 Риск двойки: ${badSubjects.join(', ')}`;
                badgeClass = 'badge-risk';
            } else if (troiki === 0 && chetverki === 0 && pyaterki > 0) {
                category = 'medal';
                badgeText = '🥇 Отличник';
                badgeClass = 'badge-medal';
            } else if (troiki === 0 && (chetverki === 1 || chetverki === 2)) {
                category = 'one_two_fours';
                badgeText = `🥈 1-2 четверки: ${chetverkiSubjects.join(', ')}`;
                badgeClass = 'badge-good';
            } else if ((troiki === 1 || troiki === 2) && (chetverki + pyaterki) > 0) {
                category = 'one_two_threes';
                badgeText = `⚠️ 1-2 тройки: ${troikiSubjects.join(', ')}`;
                badgeClass = 'badge-warn';
            }

            return {
                id: st.id,
                name: st.name,
                gpa,
                subjects,
                dvoiki, troiki, chetverki, pyaterki,
                category, badgeText, badgeClass,
                troikiSubjects, chetverkiSubjects, badSubjects
            };
        });

        const rankSorted = [...studentStats].sort((a, b) => {
            if (a.gpa === null) return 1;
            if (b.gpa === null) return -1;
            return b.gpa - a.gpa;
        });
        rankSorted.forEach((st, idx) => { st.rank = idx + 1; });

        const subjectStats = {};
        subjectOrder.forEach(sub => {
            let totalWeightedSum = 0, totalWeightsSum = 0, marksCount = 0;
            const marksCounts = { '5': 0, '4': 0, '3': 0, '2': 0 };

            studentStats.forEach(st => {
                const sData = st.subjects[sub];
                if (!sData || !sData.marks.length) return;

                sData.marks.forEach(m => {
                    const val = parseInt(m.name, 10);
                    const w = Number(m.weight) || 1;
                    if (!isNaN(val)) {
                        totalWeightedSum += val * w;
                        totalWeightsSum += w;
                        marksCount++;
                        if (marksCounts[String(val)] !== undefined) marksCounts[String(val)]++;
                    }
                });
            });

            const subAvg = totalWeightsSum > 0 ? totalWeightedSum / totalWeightsSum : null;
            const studentsWithMarks = studentStats.filter(st => st.subjects[sub]?.marks.length > 0).length || 1;

            const subTeachers = [...new Set(
                allGroupIds
                    .filter(gid => (groupSubjects[gid] || `Группа ${gid}`) === sub)
                    .map(gid => groupTeachers[gid])
                    .filter(t => t && t !== '—')
            )];
            const tFio = subTeachers.length > 0 ? subTeachers.join(', ') : '—';

            subjectStats[sub] = {
                subject: sub,
                teacher: tFio,
                teachers: subTeachers,
                avg: subAvg,
                marksCount,
                marksCounts,
                marksPerStudent: marksCount / studentsWithMarks
            };
        });

        const subjectToGroups = {};
        allGroupIds.forEach(gid => {
            const sub = groupSubjects[gid] || `Группа ${gid}`;
            if (!subjectToGroups[sub]) subjectToGroups[sub] = [];
            subjectToGroups[sub].push(gid);
        });

        const teacherStats = [];
        allGroupIds.forEach(gid => {
            const sub = groupSubjects[gid] || `Группа ${gid}`;
            const subId = groupSubjectIds[gid] ? String(groupSubjectIds[gid]) : '';
            const tFio = groupTeachers[gid] || '—';
            const rawGName = groupNames[gid] || '';
            const gStudents = groupStudents[gid] || [];

            const gMarks = periodMarks.filter(m => String(m.group_id) === String(gid));
            let totalWeightedSum = 0, totalWeightsSum = 0, marksCount = 0;
            const marksCounts = { '5': 0, '4': 0, '3': 0, '2': 0 };

            gMarks.forEach(m => {
                const val = parseInt(m.name, 10);
                const w = Number(m.weight) || 1;
                if (!isNaN(val)) {
                    totalWeightedSum += val * w;
                    totalWeightsSum += w;
                    marksCount++;
                    if (marksCounts[String(val)] !== undefined) marksCounts[String(val)]++;
                }
            });

            const avg = totalWeightsSum > 0 ? totalWeightedSum / totalWeightsSum : null;
            const studentsInGroup = gStudents.length > 0
                ? gStudents.length
                : (new Set(gMarks.map(m => m.student_profile_id)).size || 1);

            const marksPerStudent = studentsInGroup > 0 ? marksCount / studentsInGroup : 0;

            let finalPostedCount = 0;
            if (subId && subjectFinalStudents.has(subId)) {
                const postedSet = subjectFinalStudents.get(subId);
                finalPostedCount = gStudents.length
                    ? gStudents.filter(sid => postedSet.has(Number(sid))).length
                    : postedSet.size;
            }

            let displaySubject = sub;
            const subGroups = subjectToGroups[sub] || [];
            if (subGroups.length > 1) {
                const subLabel = extractSubgroupLabel(rawGName);
                if (subLabel) {
                    displaySubject = `${sub} (${subLabel})`;
                } else {
                    const gIdx = subGroups.indexOf(gid);
                    displaySubject = `${sub} (Группа ${gIdx + 1})`;
                }
            }

            teacherStats.push({
                groupId: gid,
                teacher: tFio,
                subject: displaySubject,
                baseSubject: sub,
                avg,
                marksCount,
                marksCounts,
                marksPerStudent,
                studentsCount: studentsInGroup,
                finalPostedCount
            });
        });

        const validGpas = studentStats.map(s => s.gpa).filter(g => g !== null);
        const classGpa = validGpas.length ? validGpas.reduce((a, b) => a + b, 0) / validGpas.length : 0;
        const total = studentStats.length || 1;

        const medalCount = studentStats.filter(s => s.category === 'medal').length;
        const oneTwoFoursCount = studentStats.filter(s => s.category === 'one_two_fours').length;
        const oneTwoThreesCount = studentStats.filter(s => s.category === 'one_two_threes').length;
        const riskCount = studentStats.filter(s => s.category === 'risk').length;

        const qualityCount = studentStats.filter(s => s.dvoiki === 0 && s.troiki === 0 && (s.chetverki > 0 || s.pyaterki > 0)).length;
        const passCount = studentStats.filter(s => s.dvoiki === 0 && (s.troiki > 0 || s.chetverki > 0 || s.pyaterki > 0)).length;

        return {
            periods,
            periodMeta,
            selectedPeriodObj,
            isAllYear,
            periodLabel: isAllYear ? 'Весь учебный год' : selectedPeriodObj.name,
            hasAnyExam,
            hasAnyAttestation,
            subjectOrder,
            studentStats,
            subjectStats,
            teacherStats,
            metrics: {
                total: studentStats.length,
                classGpa,
                qualityPct: (qualityCount / total) * 100,
                passPct: (passCount / total) * 100,
                medalCount,
                oneTwoFoursCount,
                oneTwoThreesCount,
                riskCount
            }
        };
    }

    /** Открытие модального окна Аналитики оценок */
    async function openMarksAnalyticsModal() {
        marksSessionRequests = 0;
        const { ov, bodySlot, close } = openBaseModal('📊 Оценки и срезы успеваемости', 'min(1600px, 97vw)', '92vh', 'background:linear-gradient(135deg,#7c3aed,#6d28d9)!important;');
        bodySlot.style.background = '#f8fafc';
        bodySlot.innerHTML = `<div style="display:flex;justify-content:center;align-items:center;height:100%;color:#7c3aed;font-weight:600;gap:10px;"><div class="mshhlpr-loader-icon">⏳</div><span>Инициализация каталогов школы...</span></div>`;

        let logged = false;
        const logDebug = () => {
            if (logged) return;
            logged = true;
            console.log(`%c[МЭШ Помогатор][Оценки и срезы] Сессия закрыта. Всего выполнено запросов к API: ${marksSessionRequests}`, 'color:#7c3aed;font-weight:bold;font-size:12px;');
        };
        ov.querySelector('.mshhlpr-modal-close')?.addEventListener('click', logDebug, { once: true });
        ov.addEventListener('click', e => { if (e.target === ov) logDebug(); }, { once: true });
        new MutationObserver((_, obs) => {
            if (!document.body.contains(ov)) {
                logDebug();
                obs.disconnect();
            }
        }).observe(document.body, { childList: true });

        try {
            await preloadSchoolCatalogs();
            if (!document.body.contains(ov)) return;
            renderMarksAnalyticsView(bodySlot, () => { close(); logDebug(); });
        } catch (e) {
            bodySlot.innerHTML = `<div style="padding:30px;text-align:center;color:#dc2626;font-weight:600;">❌ ${e.message}</div>`;
        }
    }

    /** Рендер интерфейса аналитики с вкладками, периодами и селекторами */
    function renderMarksAnalyticsView(container, onCloseModal) {
        const styleId = 'msh-marks-analytics-css';
        if (!document.getElementById(styleId)) {
            const st = document.createElement('style');
            st.id = styleId;
            st.textContent = `
                .msh-ma-tab-btn { padding: 8px 16px; font-size: 13px; font-weight: 700; border: none; background: transparent; color: #64748b; border-bottom: 3px solid transparent; cursor: pointer; transition: all 0.15s; display: inline-flex; align-items: center; gap: 6px; }
                .msh-ma-tab-btn:hover { color: #7c3aed; }
                .msh-ma-tab-btn.active { color: #7c3aed; border-bottom-color: #7c3aed; background: #faf5ff; }
                .msh-ma-chip { padding: 4px 10px; border-radius: 9999px; font-size: 11.5px; font-weight: 600; cursor: pointer; border: 1px solid #e2e8f0; background: #fff; color: #475569; transition: all 0.15s; user-select: none; }
                .msh-ma-chip:hover { border-color: #cbd5e1; }
                .msh-ma-chip.active { background: #7c3aed; color: #fff; border-color: #7c3aed; }
                .msh-period-chip { padding: 4px 10px; border-radius: 9999px; font-size: 11.5px; font-weight: 700; cursor: pointer; border: 1px solid #ddd6fe; background: #faf5ff; color: #6d28d9; transition: all 0.15s; user-select: none; white-space: nowrap; }
                .msh-period-chip:hover { border-color: #a78bfa; background: #ede9fe; }
                .msh-period-chip.active { background: #7c3aed; color: #fff; border-color: #7c3aed; box-shadow: 0 2px 6px rgba(124,58,237,0.28); }
                .msh-ma-icon-btn { display: inline-flex; align-items: center; justify-content: center; width: 32px; height: 32px; border: 1px solid #cbd5e1; border-radius: 6px; background: #fff; color: #475569; font-size: 15px; cursor: pointer; box-sizing: border-box; transition: all 0.15s; user-select: none; padding: 0; flex-shrink: 0; }
                .msh-ma-icon-btn:hover { background: #f1f5f9; border-color: #7c3aed; color: #7c3aed; transform: rotate(45deg); }
                .msh-ma-icon-btn:active { transform: rotate(180deg) scale(0.92); }
                .msh-ma-table { width: 100%; border-collapse: separate; border-spacing: 0; font-size: 12.5px; }
                .msh-ma-table thead th { background: #f8fafc; color: #475569; font-weight: 700; padding: 8px 10px; border-bottom: 2px solid #e2e8f0; text-align: left; position: sticky; top: 0; z-index: 20; white-space: nowrap; box-shadow: inset 0 -2px 0 #cbd5e1; }
                .msh-ma-table thead th.sortable { cursor: pointer; user-select: none; transition: background 0.15s, color 0.15s; }
                .msh-ma-table thead th.sortable:hover { background: #f1f5f9 !important; }
                .msh-ma-table td { padding: 7px 10px; border-bottom: 1px solid #f1f5f9; color: #1e293b; white-space: nowrap; }
                .msh-ma-table tbody tr:hover td { background: #f8fafc !important; }
                .badge-medal { background: #fef3c7; color: #b45309; border: 1px solid #fde68a; }
                .badge-good { background: #dbeafe; color: #1d4ed8; border: 1px solid #bfdbfe; }
                .badge-warn { background: #ffedd5; color: #c2410c; border: 1px solid #fed7aa; }
                .badge-risk { background: #fee2e2; color: #b91c1c; border: 1px solid #fecaca; }
                .badge-regular { background: #f1f5f9; color: #475569; border: 1px solid #e2e8f0; }
                .msh-score-pill { display: inline-flex; align-items: center; justify-content: center; min-width: 44px; height: 24px; padding: 0 6px; border-radius: 6px; font-weight: 700; font-size: 12px; box-sizing: border-box; }
                .msh-final-pill { display: inline-flex; align-items: center; justify-content: center; border-radius: 6px; font-weight: 900; box-sizing: border-box; cursor: help; }
                .msh-final-pill-est { display: inline-flex; align-items: center; justify-content: center; min-width: 28px; height: 22px; padding: 0 5px; border-radius: 6px; font-weight: 700; font-size: 11px; background: #f8fafc; color: #64748b; border: 1px dashed #cbd5e1; box-sizing: border-box; cursor: help; }

                .msh-ma-profile-compact .mshhlpr-modal-header { padding: 12px 14px !important; border-radius: 8px !important; }
                .msh-ma-profile-compact .mshhlpr-modal-header h2 { font-size: 16px !important; line-height: 1.25 !important; }
                .msh-ma-profile-compact .mshhlpr-grid-2 { display: flex !important; flex-direction: column !important; gap: 8px !important; }
                .msh-ma-profile-compact .mshhlpr-info-card { padding: 10px 12px !important; box-shadow: 0 1px 3px rgba(0,0,0,0.05) !important; border-radius: 8px !important; }
                .msh-ma-profile-compact .mshhlpr-info-title { font-size: 12px !important; margin-bottom: 6px !important; }
                .msh-ma-profile-compact .mshhlpr-info-row { font-size: 11.5px !important; gap: 4px !important; }
            `;
            document.head.appendChild(st);
        }

        const parallels = [...new Set(state.classes.map(c => getClassParallelNum(c.name)).filter(Boolean))].sort((a, b) => a - b);

        let selectedParallel = 'all';
        let selectedClassId = null;
        let selectedTab = 'student';
        let selectedStudentId = null;
        let selectedPeriod = null; // null -> автоопределение текущего периода; '1','2','3','4' или 'all'
        let userPickedPeriod = false;
        let matrixFilter = 'all';
        let matrixDisplayMode = 'both'; // 'both' (Ср. + Итог), 'final' (Только итог), 'avg' (Только ср. б)
        let currentSort = 'rank';
        let matrixSortType = 'rank';
        let matrixSortSubject = null;
        let matrixSortDir = 'asc';
        let teacherSortCol = 'subject';
        let teacherSortDir = 'asc';
        let currentAnalytics = null;
        let currentCacheData = null;
        let fetchAbortCtrl = null;
        let showProfilePane = true;

        if (!state.studentProfileCache) state.studentProfileCache = new Map();

        container.innerHTML = `
            <div style="display:flex;flex-direction:column;height:100%;overflow:hidden;">
                <div style="background:#fff;border-bottom:1px solid #e2e8f0;padding:8px 16px;display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;flex-shrink:0;">
                    <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                        <div style="display:flex;align-items:center;gap:4px;" id="msh-ma-par-chips">
                            <span style="font-size:12px;font-weight:700;color:#64748b;margin-right:2px;">Класс:</span>
                            <div class="msh-ma-chip active" data-p="all">Все</div>
                            ${parallels.map(p => `<div class="msh-ma-chip" data-p="${p}">${p}</div>`).join('')}
                        </div>

                        <select id="msh-ma-class-sel" class="mshhlpr-select" style="min-width:140px;height:32px;font-weight:700;font-size:13px;"></select>
                        <input type="text" id="msh-ma-class-srch" class="mshhlpr-input" placeholder="🔎 Поиск..." style="width:95px;height:32px;font-size:12px;padding:0 8px;" title="Быстрый поиск по названию класса (напр. 8М-1)">
                        <button id="msh-ma-refresh-btn" class="msh-ma-icon-btn" title="Обновить данные выбранного класса с сервера">🔄</button>
                        <span id="msh-ma-cache-badge" style="font-size:11.5px;font-weight:600;padding:4px 8px;border-radius:6px;background:#f1f5f9;color:#64748b;white-space:nowrap;">⚪ Класс не выбран</span>
                    </div>

                    <div style="display:flex;align-items:center;gap:6px;">
                        <span style="font-size:12px;color:#64748b;font-weight:700;">Сортировка:</span>
                        <select id="msh-ma-sort-sel" class="mshhlpr-select" style="height:32px;font-size:12px;font-weight:600;">
                            <option value="rank">По рейтингу (Ср. б)</option>
                            <option value="alpha">По алфавиту (А-Я)</option>
                        </select>
                    </div>
                </div>

                <!-- Навигация по 4 вкладкам + переключение триместров / четвертей -->
                <div style="background:#fff;border-bottom:1px solid #e2e8f0;padding:0 16px;display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;flex-shrink:0;">
                    <div style="display:flex;gap:4px;">
                        <button class="msh-ma-tab-btn active" data-tab="student">👤 Карточка ученика</button>
                        <button class="msh-ma-tab-btn" data-tab="matrix">🏆 Рейтинг и матрица класса</button>
                        <button class="msh-ma-tab-btn" data-tab="parallel">🌐 Срез параллели</button>
                        <button class="msh-ma-tab-btn" data-tab="teachers">👨🏫 Учительский срез</button>
                    </div>
                    <div id="msh-ma-period-bar" style="display:none;align-items:center;gap:5px;padding:4px 0;flex-wrap:wrap;"></div>
                </div>

                <div id="msh-ma-body-slot" style="flex:1;min-height:0;overflow:hidden;display:flex;flex-direction:column;position:relative;"></div>
            </div>
        `;

        const classSel = container.querySelector('#msh-ma-class-sel');
        const classSrch = container.querySelector('#msh-ma-class-srch');
        const parChips = container.querySelector('#msh-ma-par-chips');
        const refreshBtn = container.querySelector('#msh-ma-refresh-btn');
        const sortSel = container.querySelector('#msh-ma-sort-sel');
        const cacheBadge = container.querySelector('#msh-ma-cache-badge');
        const periodBar = container.querySelector('#msh-ma-period-bar');
        const bodySlot = container.querySelector('#msh-ma-body-slot');
        const tabBtns = container.querySelectorAll('.msh-ma-tab-btn');

        function renderPeriodBar(sourceData = currentCacheData) {
            const periods = sourceData?.periods || [];
            if (!periods.length) {
                periodBar.style.display = 'none';
                return;
            }
            const curVal = selectedPeriod || 'all';
            periodBar.style.display = 'flex';
            periodBar.innerHTML = `
                <span style="font-size:11.5px;font-weight:700;color:#64748b;margin-right:2px;" title="${sourceData?.periodsIsFallback ? 'Периоды определены приблизительно по календарю учебного года' : 'Официальные аттестационные периоды школы'}">🗓️ Период:</span>
                ${periods.map(p => {
                    const rangeTip = (p.startDate && p.endDate) ? `${p.name} (${fmtIsoRu(p.startDate)} — ${fmtIsoRu(p.endDate)})` : p.name;
                    const active = String(curVal) === String(p.number) ? 'active' : '';
                    return `<button type="button" class="msh-period-chip ${active}" data-period="${p.number}" title="${rangeTip}">${p.name}</button>`;
                }).join('')}
                <button type="button" class="msh-period-chip ${curVal === 'all' ? 'active' : ''}" data-period="all" title="Все текущие и итоговые оценки за весь учебный год">Весь год</button>
            `;
        }

        periodBar.onclick = e => {
            const btn = e.target.closest('.msh-period-chip');
            if (!btn) return;
            const newPeriod = btn.dataset.period;
            if (String(newPeriod) === String(selectedPeriod)) return;
            selectedPeriod = newPeriod;
            userPickedPeriod = true;

            if (currentCacheData) {
                currentAnalytics = processClassAnalytics(currentCacheData, selectedPeriod);
                renderPeriodBar(currentCacheData);
            } else {
                renderPeriodBar(Array.from(state.marksCache.values())[0] || null);
            }
            renderActiveTab();
        };

        function updateClassSelectOptions() {
            const q = (classSrch?.value || '').trim().toLowerCase();
            const filtered = state.classes.filter(c => {
                const matchesParallel = selectedParallel === 'all' || getClassParallelNum(c.name) === parseInt(selectedParallel, 10);
                const matchesSearch = !q || c.name.toLowerCase().includes(q);
                return matchesParallel && matchesSearch;
            });

            const isCurrentInFiltered = selectedClassId && filtered.some(c => String(c.id) === String(selectedClassId));
            if (selectedClassId && !isCurrentInFiltered) {
                selectedClassId = null;
                cacheBadge.innerHTML = '⚪ Класс не выбран';
                cacheBadge.style.color = '#64748b'; cacheBadge.style.background = '#f1f5f9'; cacheBadge.style.border = 'none';
            }

            const placeholder = `<option value="" ${!selectedClassId ? 'selected disabled' : ''}>— Выберите класс —</option>`;
            classSel.innerHTML = placeholder + filtered.map(c => `<option value="${c.id}" ${String(c.id) === String(selectedClassId) ? 'selected' : ''}>${c.name} ${c.studentCount ? `(${c.studentCount} уч.)` : ''}</option>`).join('');
        }

        parChips.onclick = e => {
            const chip = e.target.closest('.msh-ma-chip');
            if (!chip) return;
            parChips.querySelectorAll('.msh-ma-chip').forEach(c => c.classList.remove('active'));
            chip.classList.add('active');
            selectedParallel = chip.dataset.p;
            updateClassSelectOptions();
            if (selectedTab === 'parallel') {
                renderParallelTab();
            } else if (selectedClassId) {
                onClassChange();
            } else {
                renderNoClassSelected();
            }
        };

        if (classSrch) classSrch.oninput = () => updateClassSelectOptions();

        classSel.onchange = () => {
            if (!classSel.value) return;
            selectedClassId = classSel.value;
            onClassChange();
        };

        sortSel.onchange = () => {
            currentSort = sortSel.value;
            if (currentSort === 'alpha') {
                matrixSortType = 'name';
                matrixSortDir = 'asc';
            } else {
                matrixSortType = 'rank';
                matrixSortDir = 'asc';
            }
            matrixSortSubject = null;
            renderActiveTab();
        };

        tabBtns.forEach(btn => {
            btn.onclick = () => {
                tabBtns.forEach(b => b.classList.remove('active'));
                btn.classList.add('active');
                selectedTab = btn.dataset.tab;
                renderActiveTab();
            };
        });

        refreshBtn.onclick = () => {
            if (!selectedClassId) {
                alert('Пожалуйста, сначала выберите класс в списке!');
                return;
            }
            onClassChange(true);
        };

        async function onClassChange(forceRefresh = false) {
            if (!selectedClassId) {
                renderNoClassSelected();
                return;
            }

            const clsObj = state.classes.find(c => String(c.id) === String(selectedClassId));
            if (!clsObj) return;

            const inMemory = state.marksCache.get(clsObj.id);
            if (!forceRefresh && inMemory?.cacheVersion === MARKS_CACHE_VERSION && inMemory?.updatedAt) {
                cacheBadge.innerHTML = `💾 ${inMemory.className}: кэш от ${inMemory.updatedAt}`;
                cacheBadge.style.color = '#15803d'; cacheBadge.style.background = '#dcfce7'; cacheBadge.style.border = '1px solid #bbf7d0';
            } else {
                cacheBadge.innerHTML = `⏳ Загрузка ${clsObj.name}...`;
                cacheBadge.style.color = '#854d0e'; cacheBadge.style.background = '#fef3c7'; cacheBadge.style.border = '1px solid #fde68a';
            }

            fetchAbortCtrl?.abort();
            fetchAbortCtrl = new AbortController();
            const signal = fetchAbortCtrl.signal;

            bodySlot.innerHTML = `
                <div style="display:flex;flex-direction:column;align-items:center;justify-content:center;height:100%;gap:12px;">
                    <div class="mshhlpr-loader-icon" style="font-size:24px;">⏳</div>
                    <div id="msh-ma-prog-txt" style="font-size:14px;font-weight:700;color:#7c3aed;">Подготовка к загрузке оценок ${clsObj.name}...</div>
                    <div style="width:260px;height:8px;background:#e2e8f0;border-radius:9999px;overflow:hidden;">
                        <div id="msh-ma-prog-bar" style="width:10%;height:100%;background:#7c3aed;transition:width 0.2s;"></div>
                    </div>
                </div>
            `;

            const progTxt = bodySlot.querySelector('#msh-ma-prog-txt');
            const progBar = bodySlot.querySelector('#msh-ma-prog-bar');
            const onProg = (pct, text) => {
                if (progBar) progBar.style.width = `${pct}%`;
                if (progTxt) progTxt.textContent = text;
            };

            try {
                const data = await loadClassAnalyticsData(clsObj, forceRefresh, onProg, signal);
                if (!data || signal.aborted) return;

                currentCacheData = data;

                // Автовыбор текущего активного периода при первом открытии или если выбранный номер отсутствует в новом классе
                const hasChosenPeriod = selectedPeriod === 'all' || (selectedPeriod && data.periods?.some(p => String(p.number) === String(selectedPeriod)));
                if (!userPickedPeriod || !hasChosenPeriod) {
                    selectedPeriod = detectActivePeriodNum(data.periods, data.marks);
                }

                currentAnalytics = processClassAnalytics(data, selectedPeriod);
                renderPeriodBar(data);

                cacheBadge.innerHTML = `💾 ${data.className}: кэш от ${data.updatedAt}`;
                cacheBadge.style.color = '#15803d'; cacheBadge.style.background = '#dcfce7'; cacheBadge.style.border = '1px solid #bbf7d0';

                if (!selectedStudentId || !currentAnalytics.studentStats.some(s => String(s.id) === String(selectedStudentId))) {
                    selectedStudentId = currentAnalytics.studentStats[0]?.id || null;
                }

                renderActiveTab();
            } catch (err) {
                if (err.name === 'AbortError') return;
                cacheBadge.innerHTML = '❌ Ошибка';
                cacheBadge.style.color = '#b91c1c'; cacheBadge.style.background = '#fee2e2';
                bodySlot.innerHTML = `<div style="padding:40px;text-align:center;color:#dc2626;font-weight:700;">❌ Ошибка загрузки оценок: ${err.message}</div>`;
            }
        }

        function renderNoClassSelected() {
            cacheBadge.innerHTML = '⚪ Класс не выбран';
            cacheBadge.style.color = '#64748b'; cacheBadge.style.background = '#f1f5f9'; cacheBadge.style.border = '1px solid #e2e8f0';
            periodBar.style.display = 'none';
            bodySlot.innerHTML = `
                <div style="display:flex;flex-direction:column;align-items:center;justify-content:center;height:100%;color:#64748b;gap:12px;text-align:center;padding:20px;">
                    <div style="font-size:48px;">📚</div>
                    <div style="font-size:17px;font-weight:700;color:#1e293b;">Выберите класс для просмотра успеваемости</div>
                    <div style="font-size:13px;max-width:440px;color:#64748b;line-height:1.5;">
                        Укажите нужный класс в выпадающем списке сверху (или выберите параллель), чтобы открыть сводные оценки по триместрам / четвертям, итоговые оценки и рейтинг.
                    </div>
                </div>
            `;
        }

        function getSortedStudentsList() {
            if (!currentAnalytics) return [];
            const list = [...currentAnalytics.studentStats];
            if (currentSort === 'alpha') {
                return list.sort((a, b) => a.name.localeCompare(b.name, 'ru'));
            }
            return list.sort((a, b) => {
                if (a.gpa === null) return 1;
                if (b.gpa === null) return -1;
                return b.gpa - a.gpa;
            });
        }

        function getMatrixSortedList() {
            if (!currentAnalytics) return [];
            const list = [...currentAnalytics.studentStats];

            if (matrixSortType === 'subject' && (!matrixSortSubject || !currentAnalytics.subjectOrder.includes(matrixSortSubject))) {
                matrixSortType = 'rank';
                matrixSortDir = 'asc';
                matrixSortSubject = null;
            }

            const getSubjectSortVal = (st, sub) => {
                const sd = st.subjects?.[sub];
                if (!sd) return null;
                const fNum = sd.finalMark !== null ? parseInt(sd.finalMark, 10) : NaN;
                if (matrixDisplayMode === 'final') {
                    if (!isNaN(fNum)) return fNum;
                    if (sd.expectedFinal !== null) return sd.expectedFinal - 0.01;
                    return null;
                }
                if (sd.avg !== null && sd.avg !== undefined) return sd.avg;
                return !isNaN(fNum) ? fNum : null;
            };

            list.sort((a, b) => {
                let res = 0;
                if (matrixSortType === 'rank') {
                    res = (a.rank ?? 999) - (b.rank ?? 999);
                    if (matrixSortDir === 'desc') res = -res;
                } else if (matrixSortType === 'name') {
                    res = (a.name || '').localeCompare(b.name || '', 'ru');
                    if (matrixSortDir === 'desc') res = -res;
                } else if (matrixSortType === 'gpa') {
                    const hasA = a.gpa !== null && a.gpa !== undefined;
                    const hasB = b.gpa !== null && b.gpa !== undefined;
                    if (!hasA && !hasB) res = 0;
                    else if (!hasA) return 1;
                    else if (!hasB) return -1;
                    else {
                        res = a.gpa - b.gpa;
                        if (matrixSortDir === 'desc') res = -res;
                    }
                } else if (matrixSortType === 'subject' && matrixSortSubject) {
                    const sA = getSubjectSortVal(a, matrixSortSubject);
                    const sB = getSubjectSortVal(b, matrixSortSubject);
                    const hasA = sA !== null && sA !== undefined;
                    const hasB = sB !== null && sB !== undefined;
                    if (!hasA && !hasB) res = 0;
                    else if (!hasA) return 1;
                    else if (!hasB) return -1;
                    else {
                        res = sA - sB;
                        if (matrixSortDir === 'desc') res = -res;
                    }
                }

                if (res === 0) {
                    res = (a.rank ?? 999) - (b.rank ?? 999);
                    if (res === 0) res = (a.name || '').localeCompare(b.name || '', 'ru');
                }
                return res;
            });

            return list;
        }

        function renderActiveTab() {
            if (selectedTab === 'parallel') {
                renderParallelTab();
                return;
            }
            if (!currentAnalytics) {
                renderNoClassSelected();
                return;
            }
            if (selectedTab === 'student') renderStudentCardTab();
            else if (selectedTab === 'matrix') renderClassMatrixTab();
            else if (selectedTab === 'teachers') renderTeachersTab();
        }

        // =====================================================================
        // ВКЛАДКА 1: КАРТОЧКА УЧЕНИКА
        // =====================================================================
        function renderStudentCardTab(shouldScroll = false) {
            const st = currentAnalytics.studentStats.find(s => String(s.id) === String(selectedStudentId)) || currentAnalytics.studentStats[0];
            if (!st) {
                bodySlot.innerHTML = '<div style="padding:30px;text-align:center;color:#64748b;">Нет учеников в данном классе</div>';
                return;
            }

            const currentClassKey = String(currentCacheData?.className || selectedClassId);
            const curPeriodKey = String(selectedPeriod || 'all');
            const needsShell = !bodySlot.querySelector('#msh-st-list') || bodySlot.dataset.renderedClassKey !== currentClassKey;

            if (needsShell) {
                bodySlot.dataset.renderedClassKey = currentClassKey;
                bodySlot.dataset.renderedSort = currentSort;
                bodySlot.dataset.renderedPeriod = curPeriodKey;
                bodySlot.innerHTML = `
                    <div style="display:flex;height:100%;overflow:hidden;">
                        <div style="width:235px;border-right:1px solid #e2e8f0;background:#fff;display:flex;flex-direction:column;flex-shrink:0;">
                            <div style="padding:10px 12px;border-bottom:1px solid #e2e8f0;">
                                <input type="text" id="msh-st-search" placeholder="🔍 Поиск ученика..." class="mshhlpr-input" style="width:100%;box-sizing:border-box;font-size:12.5px;padding:6px 10px;height:32px;">
                            </div>
                            <div style="flex:1;overflow-y:auto;padding:6px 8px;" id="msh-st-list"></div>
                        </div>

                        <div style="flex:1;height:100%;overflow:hidden;padding:14px 18px;display:flex;flex-direction:column;gap:10px;" id="msh-st-details"></div>

                        <div id="msh-st-profile-pane" style="width:330px;border-left:1px solid #e2e8f0;background:#f8fafc;display:${showProfilePane ? 'flex' : 'none'};flex-direction:column;flex-shrink:0;overflow-y:auto;height:100%;"></div>
                    </div>
                `;
            }

            const searchInp = bodySlot.querySelector('#msh-st-search');
            const listDiv = bodySlot.querySelector('#msh-st-list');
            const detailsDiv = bodySlot.querySelector('#msh-st-details');
            const profilePane = bodySlot.querySelector('#msh-st-profile-pane');

            function renderSidebarList(filter = '') {
                const q = filter.trim().toLowerCase();
                const sortedList = getSortedStudentsList();
                const matched = sortedList.filter(s => s.name.toLowerCase().includes(q));

                listDiv.innerHTML = matched.map(s => {
                    const isSel = String(s.id) === String(selectedStudentId || st.id);
                    const col = getMarkColor(s.gpa);
                    return `
                        <div class="msh-st-row" data-id="${s.id}" style="padding:8px 10px;border-radius:6px;cursor:pointer;display:flex;align-items:center;justify-content:space-between;gap:8px;background:${isSel ? '#ede9fe' : 'transparent'};margin-bottom:2px;">
                            <div style="display:flex;flex-direction:column;min-width:0;">
                                <span class="msh-st-name" style="font-size:12.5px;font-weight:${isSel ? '700' : '600'};color:${isSel ? '#6d28d9' : '#1e293b'};overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${s.name}</span>
                                <span style="font-size:11px;color:#64748b;">#${s.rank} в классе</span>
                            </div>
                            <span class="msh-score-pill" style="background:${col.bg};color:${col.color};border:1px solid ${col.border};">${col.text}</span>
                        </div>
                    `;
                }).join('');
            }

            if (needsShell) {
                searchInp.oninput = () => renderSidebarList(searchInp.value);
                listDiv.onclick = e => {
                    const row = e.target.closest('.msh-st-row');
                    if (!row) return;
                    const clickedId = row.dataset.id;
                    if (String(clickedId) === String(selectedStudentId)) return;
                    selectedStudentId = clickedId;
                    selectStudent(selectedStudentId, false);
                };
                renderSidebarList();
            }

            function selectStudent(stId, scrollIntoView = false) {
                const curSt = currentAnalytics.studentStats.find(s => String(s.id) === String(stId)) || currentAnalytics.studentStats[0];
                if (!curSt) return;

                listDiv.querySelectorAll('.msh-st-row').forEach(row => {
                    const isSel = String(row.dataset.id) === String(curSt.id);
                    row.style.background = isSel ? '#ede9fe' : 'transparent';
                    const nameSpan = row.querySelector('.msh-st-name') || row.querySelector('span');
                    if (nameSpan) {
                        nameSpan.style.fontWeight = isSel ? '700' : '600';
                        nameSpan.style.color = isSel ? '#6d28d9' : '#1e293b';
                    }
                });

                if (scrollIntoView) {
                    const selRow = listDiv.querySelector(`.msh-st-row[data-id="${curSt.id}"]`);
                    selRow?.scrollIntoView({ block: 'nearest' });
                }

                renderStudentDetails(curSt);
                loadRightProfilePane(curSt);
            }

            function renderStudentDetails(studentObj) {
                const gpaCol = getMarkColor(studentObj.gpa);
                const totalMarksCount = Object.values(studentObj.subjects).reduce((acc, d) => acc + d.count, 0);
                const { periods, periodMeta, isAllYear, selectedPeriodObj, periodLabel, hasAnyExam, hasAnyAttestation } = currentAnalytics;

                const periodRangeStr = (!isAllYear && selectedPeriodObj?.startDate && selectedPeriodObj?.endDate)
                    ? ` (${fmtIsoRu(selectedPeriodObj.startDate)}–${fmtIsoRu(selectedPeriodObj.endDate)})`
                    : '';

                const sortedSubjects = Object.entries(studentObj.subjects)
                    .map(([subj, d]) => ({ subj, ...d }))
                    .sort((a, b) => a.subj.localeCompare(b.subj, 'ru'));

                const finalColHeader = `За ${periodMeta.singular}`;

                const theadHtml = isAllYear
                    ? `<tr>
                            <th>Предмет</th>
                            <th>Преподаватель</th>
                            <th style="text-align:center;">Ср. балл</th>
                            ${periods.map(p => `<th style="text-align:center;" title="${p.name}">${p.shortName}</th>`).join('')}
                            <th style="text-align:center;" title="Годовая оценка">Год</th>
                            ${hasAnyExam ? '<th style="text-align:center;" title="Экзамен">Экз.</th>' : ''}
                            ${hasAnyAttestation ? '<th style="text-align:center;" title="Итоговая аттестация">Итог</th>' : ''}
                            <th>Текущие оценки</th>
                            <th style="text-align:center;">Всего</th>
                       </tr>`
                    : `<tr>
                            <th>Предмет</th>
                            <th>Преподаватель</th>
                            <th style="text-align:center;">Ср. балл</th>
                            <th style="text-align:center;" title="Итоговая оценка ${periodMeta.genitive} (или прогноз ≈ по среднему баллу)">${finalColHeader}</th>
                            <th>Текущие оценки (${periodLabel})</th>
                            <th style="text-align:center;">Всего</th>
                       </tr>`;

                const rowsHtml = sortedSubjects.map(s => {
                    const c = getMarkColor(s.avg);
                    if (isAllYear) {
                        return `
                            <tr>
                                <td style="font-weight:700;">${s.subj}</td>
                                <td style="color:#64748b;">${s.teacher}</td>
                                <td style="text-align:center;"><span class="msh-score-pill" style="background:${c.bg};color:${c.color};border:1px solid ${c.border};">${c.text}</span></td>
                                ${periods.map(p => `<td style="text-align:center;">${renderFinalMarkBadge(s.finalsByPeriod?.[p.number] ?? null, null, p.name, true)}</td>`).join('')}
                                <td style="text-align:center;">${renderFinalMarkBadge(s.yearMark, s.expectedFinal, 'Год', true)}</td>
                                ${hasAnyExam ? `<td style="text-align:center;">${renderFinalMarkBadge(s.examMark, null, 'Экзамен', true)}</td>` : ''}
                                ${hasAnyAttestation ? `<td style="text-align:center;">${renderFinalMarkBadge(s.attestationMark, null, 'Итоговая', true)}</td>` : ''}
                                <td style="font-family:'Segoe UI',monospace;font-size:13px;letter-spacing:0.5px;">${s.str}</td>
                                <td style="color:#64748b;text-align:center;">${s.count}</td>
                            </tr>
                        `;
                    }
                    return `
                        <tr>
                            <td style="font-weight:700;">${s.subj}</td>
                            <td style="color:#64748b;">${s.teacher}</td>
                            <td style="text-align:center;"><span class="msh-score-pill" style="background:${c.bg};color:${c.color};border:1px solid ${c.border};">${c.text}</span></td>
                            <td style="text-align:center;">${renderFinalMarkBadge(s.finalMark, s.expectedFinal, periodLabel)}</td>
                            <td style="font-family:'Segoe UI',monospace;font-size:13px;letter-spacing:0.5px;">${s.str}</td>
                            <td style="color:#64748b;text-align:center;">${s.count}</td>
                        </tr>
                    `;
                }).join('');

                detailsDiv.innerHTML = `
                    <div style="background:#fff;border:1px solid #e2e8f0;border-radius:10px;padding:12px 18px;display:flex;align-items:center;justify-content:space-between;gap:14px;box-shadow:0 1px 3px rgba(0,0,0,0.05);flex-shrink:0;">
                        <div style="display:flex;flex-direction:column;gap:5px;">
                            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                                <h3 style="margin:0;font-size:17px;color:#1e293b;font-weight:800;">${studentObj.name}</h3>
                                <span class="mshhlpr-badge" style="background:#f1f5f9;color:#475569;font-weight:700;">${currentCacheData.className}</span>
                                <span class="mshhlpr-badge" style="background:#ede9fe;color:#7c3aed;font-weight:700;">#${studentObj.rank} в рейтинге</span>
                                <span class="mshhlpr-badge" style="background:#faf5ff;color:#6d28d9;border:1px solid #ddd6fe;font-weight:700;">🗓️ ${periodLabel}${periodRangeStr}</span>
                            </div>
                            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                                <span class="mshhlpr-badge ${studentObj.badgeClass}" style="font-weight:700;">${studentObj.badgeText}</span>
                                <span style="font-size:12px;color:#64748b;">Кл. рук: <b>${currentCacheData.mentorName}</b></span>
                                <span style="font-size:12px;color:#64748b;">• Оценок в периоде: <b>${totalMarksCount}</b></span>
                            </div>
                        </div>

                        <div style="display:flex;align-items:center;gap:10px;">
                            <button id="msh-toggle-profile-btn" class="mshhlpr-universal-toggle-btn mshhlpr-compact-toggle" style="background:#fff!important;border:1px solid #cbd5e1!important;color:#475569!important;height:34px;padding:0 10px;cursor:pointer;border-radius:6px!important;" title="Показать или скрыть личное дело ученика справа">
                                <span class="mshhlpr-universal-toggle-text" style="color:#475569!important;font-weight:700;font-size:12px;">👤 Личное дело</span>
                            </button>

                            <button id="msh-print-st-btn" class="mshhlpr-universal-toggle-btn mshhlpr-compact-toggle" style="background:#7c3aed!important;color:#fff!important;height:34px;padding:0 14px;cursor:pointer;border:none!important;border-radius:6px!important;">
                                <span class="mshhlpr-universal-toggle-text" style="color:#fff!important;font-weight:700;font-size:12.5px;">🖨️ Лист для родителей</span>
                            </button>
                            <div style="display:flex;flex-direction:column;align-items:center;background:${gpaCol.bg};border:2px solid ${gpaCol.border};border-radius:8px;padding:6px 14px;">
                                <span style="font-size:11px;font-weight:700;color:${gpaCol.color};">Ср. б</span>
                                <span style="font-size:20px;font-weight:900;color:${gpaCol.color};line-height:1;">${gpaCol.text}</span>
                            </div>
                        </div>
                    </div>

                    <div style="flex:1;background:#fff;border:1px solid #e2e8f0;border-radius:10px;overflow:hidden;display:flex;flex-direction:column;box-shadow:0 1px 3px rgba(0,0,0,0.05);">
                        <div style="padding:10px 16px;border-bottom:1px solid #e2e8f0;background:#f8fafc;font-weight:700;color:#475569;font-size:12.5px;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;flex-shrink:0;">
                            <span>📚 Оценки ученика по предметам (${sortedSubjects.length}) — ${periodLabel}</span>
                            <span style="font-size:11px;font-weight:600;color:#64748b;">Плотная рамка = выставлена в журнале, пунктир (≈) = прогноз по ср. баллу</span>
                        </div>
                        <div style="flex:1;overflow-y:auto;overflow-x:auto;">
                            <table class="msh-ma-table">
                                <thead>${theadHtml}</thead>
                                <tbody>${rowsHtml}</tbody>
                            </table>
                        </div>
                    </div>
                `;

                detailsDiv.querySelector('#msh-toggle-profile-btn').onclick = () => {
                    showProfilePane = !showProfilePane;
                    profilePane.style.display = showProfilePane ? 'flex' : 'none';
                };

                detailsDiv.querySelector('#msh-print-st-btn').onclick = () => {
                    const printSubjects = sortedSubjects.filter(s => s.count > 0 || s.hasAnyFinal);
                    const printHead = isAllYear
                        ? `<tr>
                            <th style="width:24%;">Предмет</th>
                            <th style="width:20%;">Преподаватель</th>
                            <th style="width:9%;text-align:center;">Ср. балл</th>
                            ${periods.map(p => `<th style="text-align:center;">${p.shortName}</th>`).join('')}
                            <th style="text-align:center;">Год</th>
                            <th>Текущие оценки</th>
                           </tr>`
                        : `<tr>
                            <th style="width:25%;">Предмет</th>
                            <th style="width:22%;">Преподаватель</th>
                            <th style="width:10%;text-align:center;">Ср. балл</th>
                            <th style="width:11%;text-align:center;">${finalColHeader}</th>
                            <th>Текущие оценки</th>
                           </tr>`;

                    const printRows = printSubjects.map(s => {
                        if (isAllYear) {
                            return `
                                <tr>
                                    <td><b>${s.subj}</b></td>
                                    <td>${s.teacher}</td>
                                    <td style="text-align:center;font-weight:bold;">${s.avg !== null ? s.avg.toFixed(2) : '—'}</td>
                                    ${periods.map(p => `<td style="text-align:center;font-weight:bold;">${s.finalsByPeriod?.[p.number] || '—'}</td>`).join('')}
                                    <td style="text-align:center;font-weight:bold;">${s.yearMark || '—'}</td>
                                    <td style="font-family:'Segoe UI',monospace;font-size:12px;">${s.str}</td>
                                </tr>
                            `;
                        }
                        return `
                            <tr>
                                <td><b>${s.subj}</b></td>
                                <td>${s.teacher}</td>
                                <td style="text-align:center;font-weight:bold;">${s.avg !== null ? s.avg.toFixed(2) : '—'}</td>
                                <td style="text-align:center;font-weight:bold;">${s.finalMark ?? (s.expectedFinal ? `≈${s.expectedFinal}` : '—')}</td>
                                <td style="font-family:'Segoe UI',monospace;font-size:12.5px;">${s.str}</td>
                            </tr>
                        `;
                    }).join('');

                    const printFrame = document.createElement('iframe');
                    printFrame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden;';
                    document.body.appendChild(printFrame);

                    const doc = printFrame.contentWindow.document;
                    doc.open();
                    doc.write(`
                        <!DOCTYPE html>
                        <html><head><meta charset="utf-8"><title>Ведомость успеваемости - ${studentObj.name}</title>
                        <style>
                            @page { size: A4 portrait; margin: 12mm 10mm 12mm 10mm; }
                            @media print { body { -webkit-print-color-adjust: exact; print-color-adjust: exact; } }
                            body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #1e293b; padding: 0; margin: 0; }
                            h2 { margin: 0 0 6px 0; font-size: 19px; }
                            .meta { font-size: 13px; color: #64748b; margin-bottom: 12px; }
                            .gpa { display: inline-block; padding: 4px 10px; background: #f8fafc; border-left: 4px solid #7c3aed; font-size: 14px; margin-bottom: 12px; border-radius: 4px; }
                            table { width: 100%; border-collapse: collapse; font-size: 12px; }
                            th { background: #f1f5f9; padding: 7px 8px; border-bottom: 2px solid #cbd5e1; text-align: left; }
                            td { padding: 6px 8px; border-bottom: 1px solid #e2e8f0; }
                            .footer { margin-top: 35px; font-size: 11px; color: #94a3b8; display: flex; justify-content: space-between; }
                        </style></head><body>
                        <h2>Ведомость успеваемости: ${studentObj.name}</h2>
                        <div class="meta">Класс: <b>${currentCacheData.className}</b> | Период: <b>${periodLabel}${periodRangeStr}</b> | Кл. руководитель: <b>${currentCacheData.mentorName}</b> | Дата: <b>${new Date().toLocaleDateString('ru-RU')}</b></div>
                        <div class="gpa">Средний балл (Ср. б): <b style="font-size:16px;color:#7c3aed;">${studentObj.gpa !== null ? studentObj.gpa.toFixed(2) : '—'}</b></div>
                        <table><thead>${printHead}</thead><tbody>${printRows}</tbody></table>
                        <div class="footer"><span>Сформировано с помощью «МЭШ Помогатор»</span><span>Подпись родителя: _________________________</span></div>
                        </body></html>
                    `);
                    doc.close();

                    setTimeout(() => {
                        printFrame.contentWindow.focus();
                        printFrame.contentWindow.print();
                        setTimeout(() => printFrame.remove(), 2500);
                    }, 300);
                };
            }

            async function loadRightProfilePane(studentObj) {
                if (!profilePane) return;
                profilePane.innerHTML = `
                    <div style="display:flex;flex-direction:column;align-items:center;justify-content:center;height:100%;color:#7c3aed;gap:8px;padding:20px;text-align:center;">
                        <div class="mshhlpr-loader-icon" style="font-size:24px;">⏳</div>
                        <div style="font-size:12px;font-weight:600;">Загрузка личного дела...</div>
                    </div>
                `;

                let live = state.studentProfileCache.get(studentObj.id);
                if (!live) {
                    live = await marksApiGet(`${getApiBase()}/api/ej/core/teacher/v1/student_profiles/${studentObj.id}?with_user_info=true&with_attendances_count=true`, 'teacherweb').catch(() => null);
                    if (live) state.studentProfileCache.set(studentObj.id, live);
                }

                if (!profilePane || String(selectedStudentId) !== String(studentObj.id)) return;

                const u = live?.user || live?.person || live || {};
                const cardHtml = buildFullCardHtml({
                    id: studentObj.id,
                    fio: studentObj.name,
                    cls: currentCacheData?.className || '—',
                    mentor: live?.mentors?.[0]?.name || currentCacheData?.mentorName || '—',
                    age: live?.age ? `${live.age} лет` : '—',
                    sex: (u.sex || live?.sex) === 'male' ? '👦 Муж' : ((u.sex || live?.sex) === 'female' ? '👧 Жен' : '—'),
                    birthDate: u.birth_date || live?.birth_date || '—',
                    snils: live?.snils || '—',
                    phone: u.phone_number || live?.phone_number || '—',
                    email: u.email || live?.email || '—',
                    building: currentCacheData?.buildingName || '',
                    login: live?.gusoev_login || '—',
                    absences: live?.non_attendance ?? '0',
                    peGroup: PE_GROUPS[live?.physical_training_group_id] || '—',
                    parents: live?.parents || []
                }, { profileLink: true });

                profilePane.innerHTML = `
                    <div class="msh-ma-profile-compact" style="padding:10px;display:flex;flex-direction:column;gap:8px;">
                        ${cardHtml}
                    </div>
                `;
            }

            if (!needsShell && (bodySlot.dataset.renderedSort !== currentSort || bodySlot.dataset.renderedPeriod !== curPeriodKey)) {
                bodySlot.dataset.renderedSort = currentSort;
                bodySlot.dataset.renderedPeriod = curPeriodKey;
                const prevScroll = listDiv.scrollTop;
                renderSidebarList(searchInp.value);
                listDiv.scrollTop = prevScroll;
            }

            selectStudent(st.id, shouldScroll || needsShell);
        }

        // =====================================================================
        // ВКЛАДКА 2: МАТРИЦА КЛАССА И РЕЙТИНГ (с отображением итоговых оценок)
        // =====================================================================
        function renderClassMatrixTab() {
            const m = currentAnalytics.metrics;
            const periodLabel = currentAnalytics.periodLabel;

            bodySlot.innerHTML = `
                <div style="display:flex;flex-direction:column;height:100%;overflow:hidden;padding:12px 16px;gap:10px;">
                    <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;background:#fff;padding:8px 12px;border-radius:8px;border:1px solid #e2e8f0;flex-shrink:0;">
                        <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;" id="msh-matrix-filters">
                            <div class="msh-ma-chip ${matrixFilter === 'all' ? 'active' : ''}" data-f="all">Все (${m.total})</div>
                            <div class="msh-ma-chip ${matrixFilter === 'medal' ? 'active' : ''}" data-f="medal">🥇 Отличники (${m.medalCount})</div>
                            <div class="msh-ma-chip ${matrixFilter === 'one_two_fours' ? 'active' : ''}" data-f="one_two_fours">🥈 1–2 четверки (${m.oneTwoFoursCount})</div>
                            <div class="msh-ma-chip ${matrixFilter === 'one_two_threes' ? 'active' : ''}" data-f="one_two_threes">⚠️ 1–2 тройки (${m.oneTwoThreesCount})</div>
                            <div class="msh-ma-chip ${matrixFilter === 'risk' ? 'active' : ''}" data-f="risk" title="Ученики со средним баллом < 2.51 или двойкой">🚨 Группа риска (${m.riskCount})</div>
                        </div>

                        <div style="display:flex;gap:12px;align-items:center;flex-wrap:wrap;">
                            <div style="display:flex;gap:4px;align-items:center;" id="msh-matrix-mode">
                                <span style="font-size:11.5px;color:#64748b;font-weight:700;">Ячейки:</span>
                                <div class="msh-ma-chip ${matrixDisplayMode === 'both' ? 'active' : ''}" data-mode="both" title="Средний балл и выставленная оценка за период">Ср. + Итог</div>
                                <div class="msh-ma-chip ${matrixDisplayMode === 'final' ? 'active' : ''}" data-mode="final" title="Только оценки за ${periodLabel}">Только итог</div>
                                <div class="msh-ma-chip ${matrixDisplayMode === 'avg' ? 'active' : ''}" data-mode="avg" title="Только средний балл">Только ср. б</div>
                            </div>

                            <div style="display:flex;gap:10px;font-size:12px;color:#475569;border-left:1px solid #e2e8f0;padding-left:10px;">
                                <span>Качество: <b style="color:#15803d;">${m.qualityPct.toFixed(1)}%</b></span>
                                <span>Успеваемость: <b style="color:#0369a1;">${m.passPct.toFixed(1)}%</b></span>
                                <span>Ср. б: <b style="color:#7c3aed;">${m.classGpa.toFixed(2)}</b></span>
                            </div>
                        </div>
                    </div>

                    <div style="flex:1;background:#fff;border:1px solid #e2e8f0;border-radius:10px;overflow:auto;position:relative;">
                        <table class="msh-ma-table" id="msh-matrix-tbl">
                            <thead>
                                <tr>
                                    <th class="sortable" data-sort-type="rank" style="width:60px;min-width:60px;max-width:60px;box-sizing:border-box;text-align:center;position:sticky;left:0;top:0;z-index:26;background:#f8fafc;box-shadow:inset 0 -2px 0 #cbd5e1;" title="Сортировать по рейтингу в классе">
                                        <span>Ранг</span> <span class="msh-th-icon"></span>
                                    </th>
                                    <th class="sortable" data-sort-type="name" style="min-width:180px;box-sizing:border-box;position:sticky;left:60px;top:0;z-index:25;background:#f8fafc;box-shadow:inset -2px 0 0 #cbd5e1, inset 0 -2px 0 #cbd5e1;" title="Сортировать по алфавиту (ФИО)">
                                        <span>Ученик</span> <span class="msh-th-icon"></span>
                                    </th>
                                    <th class="sortable" data-sort-type="gpa" style="width:65px;min-width:65px;text-align:center;position:sticky;top:0;z-index:20;background:#f8fafc;box-shadow:inset 0 -2px 0 #cbd5e1;" title="Сортировать по среднему баллу">
                                        <span>Ср. б</span> <span class="msh-th-icon"></span>
                                    </th>
                                    ${currentAnalytics.subjectOrder.map(sub => `
                                        <th class="sortable" data-sort-type="subject" data-subject="${sub}" title="${sub}: нажать для сортировки" style="max-width:115px;text-align:center;position:sticky;top:0;z-index:20;background:#f8fafc;box-shadow:inset 0 -2px 0 #cbd5e1;">
                                            <div style="display:inline-flex;align-items:center;justify-content:center;gap:2px;max-width:105px;">
                                                <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${sub.length > 12 ? sub.slice(0, 11) + '…' : sub}</span>
                                                <span class="msh-th-icon"></span>
                                            </div>
                                        </th>
                                    `).join('')}
                                </tr>
                            </thead>
                            <tbody></tbody>
                        </table>
                    </div>
                </div>
            `;

            const filterContainer = bodySlot.querySelector('#msh-matrix-filters');
            const modeContainer = bodySlot.querySelector('#msh-matrix-mode');
            const tbody = bodySlot.querySelector('#msh-matrix-tbl tbody');
            const thead = bodySlot.querySelector('#msh-matrix-tbl thead');

            function updateMatrixHeaderIcons() {
                thead.querySelectorAll('th[data-sort-type]').forEach(th => {
                    const type = th.dataset.sortType;
                    const sub = th.dataset.subject;
                    const iconSpan = th.querySelector('.msh-th-icon');
                    const isActive = (matrixSortType === type) && (!sub || matrixSortSubject === sub);
                    if (iconSpan) {
                        if (isActive) {
                            iconSpan.innerHTML = matrixSortDir === 'asc'
                                ? '<span style="font-size:11px;color:#7c3aed;font-weight:900;margin-left:2px;">▲</span>'
                                : '<span style="font-size:11px;color:#7c3aed;font-weight:900;margin-left:2px;">▼</span>';
                            th.style.color = '#7c3aed';
                        } else {
                            iconSpan.innerHTML = '<span style="font-size:10px;color:#94a3b8;opacity:0.6;margin-left:2px;">⇅</span>';
                            th.style.color = '#475569';
                        }
                    }
                });
            }

            function renderRows() {
                updateMatrixHeaderIcons();
                const sortedList = getMatrixSortedList();
                const filtered = sortedList.filter(st => matrixFilter === 'all' || st.category === matrixFilter);

                if (!filtered.length) {
                    tbody.innerHTML = `<tr><td colspan="${currentAnalytics.subjectOrder.length + 3}" style="text-align:center;color:#94a3b8;padding:24px;font-size:13px;">В выбранной категории нет учеников</td></tr>`;
                    return;
                }

                tbody.innerHTML = filtered.map(st => {
                    const gpaCol = getMarkColor(st.gpa);
                    return `
                        <tr class="msh-matrix-row" data-id="${st.id}" style="cursor:pointer;" title="Нажмите, чтобы открыть карточку ученика">
                            <td style="text-align:center;font-weight:700;color:#64748b;position:sticky;left:0;z-index:16;background:#fff;width:60px;min-width:60px;max-width:60px;box-sizing:border-box;">#${st.rank}</td>
                            <td style="font-weight:700;color:#1e293b;position:sticky;left:60px;z-index:15;background:#fff;box-shadow:inset -2px 0 0 #f1f5f9;min-width:180px;box-sizing:border-box;">${st.name}</td>
                            <td style="text-align:center;"><span class="msh-score-pill" style="background:${gpaCol.bg};color:${gpaCol.color};border:1px solid ${gpaCol.border};">${gpaCol.text}</span></td>
                            ${currentAnalytics.subjectOrder.map(sub => {
                                const sd = st.subjects[sub] || {};
                                const col = getMarkColor(sd.avg);
                                if (matrixDisplayMode === 'final') {
                                    return `<td style="text-align:center;">${renderFinalMarkBadge(sd.finalMark, sd.expectedFinal, periodLabel)}</td>`;
                                }
                                if (matrixDisplayMode === 'avg') {
                                    return `<td style="text-align:center;"><span class="msh-score-pill" style="background:${col.bg};color:${col.color};border:1px solid ${col.border};font-size:11.5px;">${col.text}</span></td>`;
                                }
                                // Режим 'both': средний балл + выставленная итоговая рядом
                                if (sd.finalMark !== null && sd.finalMark !== undefined) {
                                    const avgHtml = sd.avg !== null
                                        ? `<span class="msh-score-pill" style="background:${col.bg};color:${col.color};border:1px solid ${col.border};font-size:11px;min-width:38px;padding:0 4px;">${col.text}</span>`
                                        : '';
                                    return `<td style="text-align:center;"><div style="display:inline-flex;align-items:center;justify-content:center;gap:3px;">${avgHtml}${renderFinalMarkBadge(sd.finalMark, sd.expectedFinal, periodLabel, true)}</div></td>`;
                                }
                                return `<td style="text-align:center;"><span class="msh-score-pill" style="background:${col.bg};color:${col.border};border:1px solid ${col.border};font-size:11.5px;">${col.text}</span></td>`;
                            }).join('')}
                        </tr>
                    `;
                }).join('');
            }

            filterContainer.onclick = e => {
                const chip = e.target.closest('.msh-ma-chip');
                if (!chip) return;
                filterContainer.querySelectorAll('.msh-ma-chip').forEach(c => c.classList.remove('active'));
                chip.classList.add('active');
                matrixFilter = chip.dataset.f;
                renderRows();
            };

            modeContainer.onclick = e => {
                const chip = e.target.closest('.msh-ma-chip');
                if (!chip) return;
                modeContainer.querySelectorAll('.msh-ma-chip').forEach(c => c.classList.remove('active'));
                chip.classList.add('active');
                matrixDisplayMode = chip.dataset.mode;
                renderRows();
            };

            thead.onclick = e => {
                const th = e.target.closest('th[data-sort-type]');
                if (!th) return;
                const type = th.dataset.sortType;
                const sub = th.dataset.subject;

                if (type === 'subject') {
                    if (matrixSortType === 'subject' && matrixSortSubject === sub) {
                        matrixSortDir = matrixSortDir === 'asc' ? 'desc' : 'asc';
                    } else {
                        matrixSortType = 'subject';
                        matrixSortSubject = sub;
                        matrixSortDir = 'desc';
                    }
                } else if (type === 'rank') {
                    if (matrixSortType === 'rank') matrixSortDir = matrixSortDir === 'asc' ? 'desc' : 'asc';
                    else { matrixSortType = 'rank'; matrixSortDir = 'asc'; }
                    matrixSortSubject = null;
                    if (sortSel) sortSel.value = 'rank';
                    currentSort = 'rank';
                } else if (type === 'name') {
                    if (matrixSortType === 'name') matrixSortDir = matrixSortDir === 'asc' ? 'desc' : 'asc';
                    else { matrixSortType = 'name'; matrixSortDir = 'asc'; }
                    matrixSortSubject = null;
                    if (sortSel) sortSel.value = 'alpha';
                    currentSort = 'alpha';
                } else if (type === 'gpa') {
                    if (matrixSortType === 'gpa') matrixSortDir = matrixSortDir === 'asc' ? 'desc' : 'asc';
                    else { matrixSortType = 'gpa'; matrixSortDir = 'desc'; }
                    matrixSortSubject = null;
                }

                renderRows();
            };

            tbody.onclick = e => {
                const row = e.target.closest('.msh-matrix-row');
                if (!row) return;
                selectedStudentId = row.dataset.id;
                selectedTab = 'student';
                tabBtns.forEach(b => b.classList.toggle('active', b.dataset.tab === 'student'));
                renderStudentCardTab(true);
            };

            renderRows();
        }

        // =====================================================================
        // ВКЛАДКА 3: СРЕЗ ПАРАЛЛЕЛИ (Сравнение предметов по классам в периоде)
        // =====================================================================
        async function renderParallelTab() {
            let parNum = selectedParallel !== 'all' ? selectedParallel : null;
            if (!parNum && currentCacheData?.className) {
                const p = getClassParallelNum(currentCacheData.className);
                if (p) parNum = String(p);
            }
            if (!parNum && parallels.length) parNum = String(parallels[0]);

            const parClasses = state.classes.filter(c => getClassParallelNum(c.name) === parseInt(parNum, 10));

            const getSampleCache = () => currentCacheData || parClasses.map(c => state.marksCache.get(c.id)).find(Boolean) || null;
            const sample = getSampleCache();
            if (sample && !selectedPeriod) {
                selectedPeriod = detectActivePeriodNum(sample.periods, sample.marks);
            }
            if (sample) renderPeriodBar(sample);

            const activePeriodLabel = (() => {
                if (!selectedPeriod || selectedPeriod === 'all') return 'Весь учебный год';
                const pObj = sample?.periods?.find(p => String(p.number) === String(selectedPeriod));
                return pObj ? pObj.name : `${selectedPeriod} период`;
            })();

            bodySlot.innerHTML = `
                <div style="display:flex;flex-direction:column;height:100%;overflow:hidden;padding:12px 16px;gap:10px;box-sizing:border-box;">
                    <div style="background:#fff;border:1px solid #e2e8f0;border-radius:10px;padding:12px 18px;display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;box-shadow:0 1px 3px rgba(0,0,0,0.05);flex-shrink:0;">
                        <div>
                            <h3 style="margin:0;font-size:17px;font-weight:800;color:#1e293b;">🌐 Сравнение предметов в параллели ${parNum} классов <span style="font-size:13px;font-weight:700;color:#7c3aed;background:#faf5ff;border:1px solid #ddd6fe;padding:2px 8px;border-radius:6px;margin-left:6px;">🗓️ ${activePeriodLabel}</span></h3>
                            <span style="font-size:12px;color:#64748b;">Всего классов в параллели: <b>${parClasses.length}</b></span>
                        </div>
                        <div style="display:flex;align-items:center;gap:10px;">
                            <button id="msh-load-par-btn" class="mshhlpr-universal-toggle-btn mshhlpr-compact-toggle" style="background:#7c3aed!important;color:#fff!important;height:32px;padding:0 12px;cursor:pointer;border:none!important;border-radius:6px!important;">
                                <span class="mshhlpr-universal-toggle-text" style="color:#fff!important;font-weight:700;">⚡ Загрузить данные всей параллели</span>
                            </button>
                        </div>
                    </div>

                    <div style="flex:1;min-height:0;background:#fff;border:1px solid #e2e8f0;border-radius:10px;box-shadow:0 1px 3px rgba(0,0,0,0.05);display:flex;flex-direction:column;overflow:hidden;">
                        <div style="padding:10px 16px;background:#f8fafc;border-bottom:1px solid #e2e8f0;font-weight:700;color:#475569;font-size:12.5px;flex-shrink:0;">
                            📚 Сравнение предметов по классам параллели ${parNum} (${activePeriodLabel})
                        </div>
                        <div style="flex:1;min-height:0;overflow:auto;position:relative;">
                            <table class="msh-ma-table" id="msh-par-subjects-tbl">
                                <thead>
                                    <tr>
                                        <th style="min-width:180px;position:sticky;left:0;top:0;z-index:25;background:#f8fafc;box-shadow:inset -2px 0 0 #cbd5e1, inset 0 -2px 0 #cbd5e1;">Предмет</th>
                                        ${parClasses.map(c => `<th style="text-align:center;cursor:pointer;position:sticky;top:0;z-index:20;background:#f8fafc;box-shadow:inset 0 -2px 0 #cbd5e1;" title="Нажмите, чтобы открыть класс ${c.name}" class="msh-par-col-head" data-id="${c.id}">${c.name}</th>`).join('')}
                                        <th style="text-align:center;font-weight:800;min-width:110px;position:sticky;top:0;z-index:20;background:#f8fafc;box-shadow:inset 0 -2px 0 #cbd5e1;">Ср. по параллели</th>
                                    </tr>
                                </thead>
                                <tbody></tbody>
                            </table>
                        </div>
                    </div>
                </div>
            `;

            const subjectsTbody = bodySlot.querySelector('#msh-par-subjects-tbl tbody');
            const loadAllBtn = bodySlot.querySelector('#msh-load-par-btn');

            function updateParallelTables() {
                const loadedList = [];
                parClasses.forEach(cls => {
                    const cData = state.marksCache.get(cls.id);
                    if (cData && cData.cacheVersion === MARKS_CACHE_VERSION) {
                        if (!selectedPeriod) selectedPeriod = detectActivePeriodNum(cData.periods, cData.marks);
                        const analytics = processClassAnalytics(cData, selectedPeriod || 'all');
                        loadedList.push({ cls, cData, analytics });
                    }
                });

                if (loadedList.length) renderPeriodBar(loadedList[0].cData);

                const allSubjs = new Set();
                loadedList.forEach(item => {
                    item.analytics.subjectOrder.forEach(sub => allSubjs.add(sub));
                });
                const sortedSubjs = Array.from(allSubjs).sort((a, b) => a.localeCompare(b, 'ru'));

                if (!sortedSubjs.length) {
                    subjectsTbody.innerHTML = '<tr><td colspan="' + (parClasses.length + 2) + '" style="text-align:center;color:#94a3b8;padding:24px;font-size:13px;">Данные классов параллели пока не загружены. Нажмите <b>«⚡ Загрузить данные всей параллели»</b> или выберите класс в списке выше.</td></tr>';
                    return;
                }

                subjectsTbody.innerHTML = sortedSubjs.map(sub => {
                    let totalSum = 0, totalCount = 0;
                    const cells = parClasses.map(cls => {
                        const item = loadedList.find(x => String(x.cls.id) === String(cls.id));
                        const avg = item?.analytics.subjectStats[sub]?.avg;
                        if (avg !== undefined && avg !== null) {
                            totalSum += avg;
                            totalCount++;
                            const c = getMarkColor(avg);
                            return `<td style="text-align:center;"><span class="msh-score-pill" style="background:${c.bg};color:${c.color};border:1px solid ${c.border};font-size:11.5px;">${c.text}</span></td>`;
                        }
                        return '<td style="text-align:center;color:#cbd5e1;">—</td>';
                    }).join('');

                    const parAvg = totalCount > 0 ? totalSum / totalCount : null;
                    const parCol = getMarkColor(parAvg);

                    return `
                        <tr>
                            <td style="font-weight:700;color:#1e293b;position:sticky;left:0;background:#fff;z-index:10;box-shadow:inset -2px 0 0 #f1f5f9;">${sub}</td>
                            ${cells}
                            <td style="text-align:center;"><span class="msh-score-pill" style="background:${parCol.bg};color:${parCol.color};border:1px solid ${parCol.border};font-weight:800;">${parCol.text}</span></td>
                        </tr>
                    `;
                }).join('');
            }

            bodySlot.querySelectorAll('.msh-par-col-head').forEach(th => {
                th.onclick = () => {
                    selectedClassId = th.dataset.id;
                    const cls = state.classes.find(c => String(c.id) === String(selectedClassId));
                    if (cls) {
                        const par = getClassParallelNum(cls.name);
                        if (par && String(par) !== selectedParallel && selectedParallel !== 'all') {
                            selectedParallel = String(par);
                            parChips.querySelectorAll('.msh-ma-chip').forEach(c => c.classList.toggle('active', c.dataset.p === String(par)));
                        }
                    }
                    if (classSrch) classSrch.value = '';
                    updateClassSelectOptions();
                    classSel.value = selectedClassId;
                    selectedTab = 'matrix';
                    tabBtns.forEach(b => b.classList.toggle('active', b.dataset.tab === 'matrix'));
                    onClassChange();
                };
            });

            loadAllBtn.onclick = async () => {
                loadAllBtn.disabled = true;
                const origText = loadAllBtn.innerHTML;
                for (let i = 0; i < parClasses.length; i++) {
                    const cls = parClasses[i];
                    loadAllBtn.innerHTML = `<span class="mshhlpr-universal-toggle-text">⏳ Загрузка ${cls.name} (${i + 1}/${parClasses.length})...</span>`;
                    await loadClassAnalyticsData(cls, false);
                    updateParallelTables();
                }
                loadAllBtn.disabled = false;
                loadAllBtn.innerHTML = origText;
            };

            updateParallelTables();
        }

        // =====================================================================
        // ВКЛАДКА 4: УЧИТЕЛЬСКИЙ СРЕЗ (в разрезе выбранного периода + итоговые)
        // =====================================================================
        function renderTeachersTab() {
            const periodLabel = currentAnalytics.periodLabel;
            bodySlot.innerHTML = `
                <div style="display:flex;flex-direction:column;height:100%;overflow:hidden;padding:12px 16px;gap:10px;box-sizing:border-box;">
                    <div style="background:#fff;border:1px solid #e2e8f0;border-radius:10px;padding:12px 18px;display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;box-shadow:0 1px 3px rgba(0,0,0,0.05);flex-shrink:0;">
                        <div>
                            <h3 style="margin:0;font-size:17px;font-weight:800;color:#1e293b;">👨🏫 Преподаватели класса ${currentCacheData.className} <span style="font-size:13px;font-weight:700;color:#7c3aed;background:#faf5ff;border:1px solid #ddd6fe;padding:2px 8px;border-radius:6px;margin-left:6px;">🗓️ ${periodLabel}</span></h3>
                            <span style="font-size:12px;color:#64748b;">Мониторинг накопляемости оценок, итоговых и строгости оценивания за выбранный период.</span>
                        </div>
                        <div style="font-size:12px;font-weight:700;color:#64748b;background:#f8fafc;padding:6px 12px;border-radius:6px;border:1px solid #e2e8f0;">
                            Всего записей: <span style="color:#7c3aed;" id="msh-teachers-count">0</span>
                        </div>
                    </div>

                    <div style="flex:1;min-height:0;background:#fff;border:1px solid #e2e8f0;border-radius:10px;overflow:auto;position:relative;box-shadow:0 1px 3px rgba(0,0,0,0.05);">
                        <table class="msh-ma-table" id="msh-teachers-tbl">
                            <thead>
                                <tr>
                                    <th class="sortable" data-sort="teacher" style="min-width:180px;position:sticky;left:0;top:0;z-index:25;background:#f8fafc;box-shadow:inset -2px 0 0 #cbd5e1, inset 0 -2px 0 #cbd5e1;" title="Сортировать по преподавателю">Преподаватель <span class="msh-th-icon"></span></th>
                                    <th class="sortable" data-sort="subject" style="min-width:160px;position:sticky;top:0;z-index:20;background:#f8fafc;box-shadow:inset 0 -2px 0 #cbd5e1;" title="Сортировать по предмету">Предмет <span class="msh-th-icon"></span></th>
                                    <th class="sortable" data-sort="avg" style="position:sticky;top:0;z-index:20;background:#f8fafc;box-shadow:inset 0 -2px 0 #cbd5e1;" title="Сортировать по среднему баллу">Ср. балл <span class="msh-th-icon"></span></th>
                                    <th class="sortable" data-sort="marksCount" style="text-align:center;position:sticky;top:0;z-index:20;background:#f8fafc;box-shadow:inset 0 -2px 0 #cbd5e1;" title="Сортировать по числу текущих оценок за период">Оценок выставлено <span class="msh-th-icon"></span></th>
                                    <th class="sortable" data-sort="mps" style="text-align:center;position:sticky;top:0;z-index:20;background:#f8fafc;box-shadow:inset 0 -2px 0 #cbd5e1;" title="Сортировать по накопляемости оценок в периоде">Накопляемость <span class="msh-th-icon"></span></th>
                                    <th class="sortable" data-sort="finals" style="text-align:center;position:sticky;top:0;z-index:20;background:#f8fafc;box-shadow:inset 0 -2px 0 #cbd5e1;" title="Сколько итоговых оценок выставлено за ${periodLabel}">Итоговых <span class="msh-th-icon"></span></th>
                                    <th class="sortable" data-sort="distrib" style="min-width:180px;position:sticky;top:0;z-index:20;background:#f8fafc;box-shadow:inset 0 -2px 0 #cbd5e1;" title="Сортировать по качеству успеваемости (% 5 и 4)">Распределение (5/4/3/2) <span class="msh-th-icon"></span></th>
                                </tr>
                            </thead>
                            <tbody></tbody>
                        </table>
                    </div>
                </div>
            `;

            const tbl = bodySlot.querySelector('#msh-teachers-tbl');
            const tbody = tbl.querySelector('tbody');
            const thead = tbl.querySelector('thead');
            const countBadge = bodySlot.querySelector('#msh-teachers-count');

            function updateTeachersTable() {
                const list = (currentAnalytics?.teacherStats && currentAnalytics.teacherStats.length > 0)
                    ? [...currentAnalytics.teacherStats]
                    : Object.values(currentAnalytics?.subjectStats || {});

                if (countBadge) countBadge.textContent = list.length;

                thead.querySelectorAll('th[data-sort]').forEach(th => {
                    const col = th.dataset.sort;
                    const iconSpan = th.querySelector('.msh-th-icon');
                    if (iconSpan) {
                        if (teacherSortCol === col) {
                            iconSpan.innerHTML = teacherSortDir === 'asc'
                                ? '<span style="font-size:11px;color:#7c3aed;margin-left:4px;font-weight:900;">▲</span>'
                                : '<span style="font-size:11px;color:#7c3aed;margin-left:4px;font-weight:900;">▼</span>';
                            th.style.color = '#7c3aed';
                        } else {
                            iconSpan.innerHTML = '<span style="font-size:10px;color:#94a3b8;margin-left:4px;opacity:0.6;">⇅</span>';
                            th.style.color = '#475569';
                        }
                    }
                });

                list.sort((a, b) => {
                    let res = 0;
                    if (teacherSortCol === 'teacher') {
                        res = (a.teacher || '').localeCompare(b.teacher || '', 'ru');
                    } else if (teacherSortCol === 'subject') {
                        res = (a.subject || '').localeCompare(b.subject || '', 'ru');
                    } else if (teacherSortCol === 'avg') {
                        const hasA = a.avg !== null && a.avg !== undefined;
                        const hasB = b.avg !== null && b.avg !== undefined;
                        if (!hasA && !hasB) res = 0;
                        else if (!hasA) return 1;
                        else if (!hasB) return -1;
                        else {
                            res = a.avg - b.avg;
                            if (teacherSortDir === 'desc') res = -res;
                        }
                        if (res === 0) return (a.subject || '').localeCompare(b.subject || '', 'ru');
                        return res;
                    } else if (teacherSortCol === 'marksCount') {
                        res = (a.marksCount || 0) - (b.marksCount || 0);
                    } else if (teacherSortCol === 'mps') {
                        res = (a.marksPerStudent || 0) - (b.marksPerStudent || 0);
                    } else if (teacherSortCol === 'finals') {
                        res = (a.finalPostedCount || 0) - (b.finalPostedCount || 0);
                    } else if (teacherSortCol === 'distrib') {
                        const tA = a.marksCount || 1;
                        const tB = b.marksCount || 1;
                        const qA = ((a.marksCounts?.['5'] || 0) + (a.marksCounts?.['4'] || 0)) / tA;
                        const qB = ((b.marksCounts?.['5'] || 0) + (b.marksCounts?.['4'] || 0)) / tB;
                        res = qA - qB;
                    }

                    if (teacherSortDir === 'desc') res = -res;

                    if (res === 0) {
                        const subCmp = (a.subject || '').localeCompare(b.subject || '', 'ru');
                        if (subCmp !== 0) return subCmp;
                        return (a.teacher || '').localeCompare(b.teacher || '', 'ru');
                    }
                    return res;
                });

                if (!list.length) {
                    tbody.innerHTML = '<tr><td colspan="7" style="text-align:center;color:#94a3b8;padding:24px;font-size:13px;">Данные по преподавателям пока не загружены.</td></tr>';
                    return;
                }

                tbody.innerHTML = list.map(s => {
                    const c = getMarkColor(s.avg);
                    const mps = s.marksPerStudent || 0;

                    let mpsBadge = `<span class="mshhlpr-badge" style="background:#fee2e2;color:#b91c1c;font-weight:700;">⚠️ ${mps.toFixed(1)} (Мало)</span>`;
                    if (mps >= 5.0) {
                        mpsBadge = `<span class="mshhlpr-badge" style="background:#dcfce7;color:#15803d;font-weight:700;">✅ ${mps.toFixed(1)} (Отлично)</span>`;
                    } else if (mps >= 3.0) {
                        mpsBadge = `<span class="mshhlpr-badge" style="background:#e0f2fe;color:#0369a1;font-weight:700;">ℹ️ ${mps.toFixed(1)} (Средне)</span>`;
                    }

                    const fPosted = s.finalPostedCount || 0;
                    const sTotal = s.studentsCount || 0;
                    const finalsBadge = fPosted === 0
                        ? `<span style="color:#94a3b8;font-size:12px;">0 / ${sTotal}</span>`
                        : (fPosted >= sTotal
                            ? `<span class="mshhlpr-badge" style="background:#dcfce7;color:#15803d;font-weight:700;">✅ ${fPosted} / ${sTotal}</span>`
                            : `<span class="mshhlpr-badge" style="background:#fef3c7;color:#b45309;font-weight:700;">⏳ ${fPosted} / ${sTotal}</span>`);

                    const totalMarks = s.marksCount || 0;
                    const divTotal = totalMarks || 1;
                    const p5 = Math.round(((s.marksCounts?.['5'] || 0) / divTotal) * 100);
                    const p4 = Math.round(((s.marksCounts?.['4'] || 0) / divTotal) * 100);
                    const p3 = Math.round(((s.marksCounts?.['3'] || 0) / divTotal) * 100);
                    const p2 = Math.round(((s.marksCounts?.['2'] || 0) / divTotal) * 100);

                    const studentsInfo = s.studentsCount ? ` <span style="font-size:11px;font-weight:normal;color:#64748b;" title="Учеников в группе">(${s.studentsCount} уч.)</span>` : '';

                    return `
                        <tr>
                            <td style="font-weight:700;color:#1e293b;position:sticky;left:0;background:#fff;z-index:10;box-shadow:inset -2px 0 0 #f1f5f9;">${s.teacher}</td>
                            <td style="font-weight:600;color:#7c3aed;">${s.subject}</td>
                            <td><span class="msh-score-pill" style="background:${c.bg};color:${c.color};border:1px solid ${c.border};">${c.text}</span></td>
                            <td style="text-align:center;font-weight:700;">${s.marksCount}${studentsInfo}</td>
                            <td style="text-align:center;">${mpsBadge}</td>
                            <td style="text-align:center;">${finalsBadge}</td>
                            <td style="min-width:180px;">
                                <div style="display:flex;height:14px;border-radius:4px;overflow:hidden;background:#e2e8f0;" title="5: ${p5}%, 4: ${p4}%, 3: ${p3}%, 2: ${p2}%">
                                    <div style="width:${p5}%;background:#22c55e;"></div>
                                    <div style="width:${p4}%;background:#3b82f6;"></div>
                                    <div style="width:${p3}%;background:#f59e0b;"></div>
                                    <div style="width:${p2}%;background:#ef4444;"></div>
                                </div>
                                <div style="display:flex;justify-content:space-between;font-size:10px;color:#64748b;margin-top:2px;">
                                    <span>5: ${s.marksCounts?.['5'] || 0}</span>
                                    <span>4: ${s.marksCounts?.['4'] || 0}</span>
                                    <span>3: ${s.marksCounts?.['3'] || 0}</span>
                                    <span>2: ${s.marksCounts?.['2'] || 0}</span>
                                </div>
                            </td>
                        </tr>
                    `;
                }).join('');
            }

            thead.onclick = e => {
                const th = e.target.closest('th[data-sort]');
                if (!th) return;
                const col = th.dataset.sort;
                if (teacherSortCol === col) {
                    teacherSortDir = teacherSortDir === 'asc' ? 'desc' : 'asc';
                } else {
                    teacherSortCol = col;
                    teacherSortDir = (col === 'subject' || col === 'teacher') ? 'asc' : 'desc';
                }
                updateTeachersTable();
            };

            updateTeachersTable();
        }

        updateClassSelectOptions();

        if (selectedClassId) {
            onClassChange();
        } else {
            renderNoClassSelected();
        }
    }

    // =========================================================================
    // 6. ЕДИНОЕ ВНЕДРЕНИЕ ВСЕХ 5 КНОПОК И НАБЛЮДАТЕЛЬ
    // =========================================================================
    function injectExplorerButtons() {
        if (location.pathname.replace(/\/$/, '') !== TARGET_PATH) {
            Object.values(BTN_IDS).forEach(id => document.getElementById(id)?.remove());
            return;
        }

        const aside = document.querySelector('aside.rUlQ9EWlNWIMbbZh.Et14spNe2tEZiyY3')
                   || document.querySelector('aside:has(button[data-test-id="schoolButtonChoice"]), aside:has(button[data-test-component="schoolButtonChoice"])');
        if (!aside) return;

        const configs = [
            { id: BTN_IDS.ownPupils, text: '👥 Мои ученики', bg: '', action: openOwnPupilsModal },
            { id: BTN_IDS.allPupils, text: '🏫 Все ученики школы', bg: '', action: openAllPupilsModal },
            { id: BTN_IDS.marksAnalytics, text: '📊 Оценки', bg: 'background:linear-gradient(135deg,#7c3aed,#6d28d9)!important;', action: openMarksAnalyticsModal },
            { id: BTN_IDS.teachersSch, text: '📅 Расписание учителей', bg: 'background:linear-gradient(135deg,#0284c7,#0369a1)!important;', action: () => openScheduleModal('teachers') },
            { id: BTN_IDS.classesSch, text: '📅 Расписание классов', bg: 'background:var(--mshhlpr-primary-gradient)!important;', action: () => openScheduleModal('classes') }
        ];

        let prevBtn = null;
        configs.forEach(cfg => {
            let btn = document.getElementById(cfg.id);
            if (!btn) {
                btn = document.createElement('button');
                btn.id = cfg.id;
                btn.type = 'button';
                btn.className = 'mshhlpr-universal-toggle-btn mshhlpr-compact-toggle';
                btn.style.cssText = `${cfg.bg}margin-right:6px!important;flex-shrink:0!important;cursor:pointer!important;`;
                btn.innerHTML = `<span class="mshhlpr-universal-toggle-text" style="color:#fff!important;">${cfg.text}</span>`;
                btn.onclick = e => { e.preventDefault(); e.stopPropagation(); cfg.action(); };
                prevBtn ? prevBtn.after(btn) : aside.prepend(btn);
            }
            prevBtn = btn;
        });
    }

    let scheduled = false;
    new MutationObserver(() => {
        if (!scheduled) {
            scheduled = true;
            requestAnimationFrame(() => { injectExplorerButtons(); scheduled = false; });
        }
    }).observe(document.body, { childList: true, subtree: true });

    injectExplorerButtons();
};
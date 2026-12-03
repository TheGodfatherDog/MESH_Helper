// scripts/debtorsHelper.js

(() => {
    'use strict';

    const getApiBase = () => (typeof getMeshApiBase === 'function' ? getMeshApiBase() : (window.getMeshApiBase?.() || location.origin));
    const BTN_ID = 'mesh-debtors-btn';
    const TARGET_PATH = '/teacher/study-process/journal/my';
    const SUPS = { 1: '', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹' };
    const KIND_ORDER = { quarter: 1, trimester: 2, halfyear: 3, module: 4 };
    const META = {
        quarter:   { kind: 'quarter',   singular: 'четверть',  plural: 'четверти',  short: 'ч.' },
        trimester: { kind: 'trimester', singular: 'триместр',  plural: 'триместры', short: 'тр.' },
        halfyear:  { kind: 'halfyear',  singular: 'полугодие', plural: 'полугодия', short: 'п/г' },
        module:    { kind: 'module',    singular: 'модуль',    plural: 'модули',    short: 'мод.' }
    };

    const schedCache = new Map();
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    const pad = n => String(n).padStart(2, '0');
    const fmtDate = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    const ruDate = iso => iso?.length >= 10 ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}` : '';
    const esc = s => String(s ?? '').replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));

    function normDate(raw) {
        if (!raw) return '';
        if (Array.isArray(raw) && raw.length >= 3) return `${raw[0]}-${pad(raw[1])}-${pad(raw[2])}`;
        const s = String(raw).trim();
        const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
        if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
        const ru = s.match(/^(\d{2})\.(\d{2})\.(\d{4})/);
        return ru ? `${ru[3]}-${ru[2]}-${ru[1]}` : '';
    }

    function resolveAid(aid) {
        const ok = v => { const n = Number(v); return n > 0 && n < 100 ? n : 0; };
        let res = ok(aid) || ok(new URLSearchParams(location.search).get('academic_year_id'));
        if (!res) {
            try {
                for (const r of performance.getEntriesByType('resource').reverse()) {
                    const m = r.name.match(/[?&]academic_year_id=(\d+)/);
                    if (m && (res = ok(m[1]))) break;
                }
            } catch {}
        }
        return res || 14;
    }

    const parseClassKey = cls => {
        const m = String(cls || '').trim().match(/^(\d+)(?:[-_ ]*(\d+))?\s*([а-яА-Яa-zA-Z]*)/);
        return m ? { g: +m[1], s: m[2] ? +m[2] : 0, l: (m[3] || '').toLowerCase() } : { g: 999, s: 999, l: String(cls || '').toLowerCase() };
    };

    const cmpClasses = (a, b) => (a.g - b.g) || (a.s - b.s) || a.l.localeCompare(b.l, 'ru');

    const getMarkStyle = avg => {
        if (avg === null || isNaN(avg)) return { bg: '#f1f5f9', color: '#64748b', border: '#e2e8f0', text: '—' };
        const r = Number(avg.toFixed(2));
        if (r >= 4.5) return { bg: '#dcfce7', color: '#15803d', border: '#bbf7d0', text: avg.toFixed(2) };
        if (r >= 3.5) return { bg: '#e0f2fe', color: '#0369a1', border: '#bae6fd', text: avg.toFixed(2) };
        if (r > 2.5)  return { bg: '#fef3c7', color: '#b45309', border: '#fde68a', text: avg.toFixed(2) };
        return { bg: '#fee2e2', color: '#b91c1c', border: '#fecaca', text: avg.toFixed(2) };
    };

    // === АТТЕСТАЦИОННЫЕ ПЕРИОДЫ ===

    function parsePeriods(raw) {
        const list = Array.isArray(raw) ? raw : (raw?.periods || raw?.attestation_periods || []);
        const items = list.reduce((acc, p) => {
            if (!p || p.deleted_at || p.is_vacation || p.is_year) return acc;
            const rawName = String(p.name || p.title || '').trim(), low = rawName.toLowerCase();
            if (/каникул|^(учебный\s+)?год$|^годов|^итогов/.test(low)) return acc;
            acc.push({
                id: p.id ?? null,
                num: Number(p.number ?? p.ordinal ?? rawName.match(/\d+/)?.[0]) || 0,
                rawName,
                startDate: normDate(p.begin_date || p.start_date || p.start_at),
                endDate: normDate(p.end_date || p.finish_date || p.stop_at)
            });
            return acc;
        }, []).sort((a, b) => (a.startDate && b.startDate && a.startDate !== b.startDate ? a.startDate.localeCompare(b.startDate) : a.num - b.num));

        if (!items.length) return null;

        const txt = `${raw?.name || ''} ${items.map(x => x.rawName).join(' ')}`.toLowerCase();
        const kind = txt.includes('четверт') ? 'quarter'
            : (txt.includes('полугод') || txt.includes('семестр')) ? 'halfyear'
            : txt.includes('триместр') ? 'trimester'
            : txt.includes('модул') ? 'module'
            : items.length === 4 ? 'quarter' : items.length === 2 ? 'halfyear' : items.length >= 5 ? 'module' : 'trimester';
        const meta = META[kind];

        return {
            meta,
            isFallback: false,
            periods: items.map((p, i) => ({
                ...p,
                number: i + 1,
                name: p.rawName || `${i + 1} ${meta.singular}`,
                shortName: `${i + 1} ${meta.short}`
            }))
        };
    }

    function fallbackPeriods(marks) {
        const d0 = marks.map(m => normDate(m.date || m.lesson_date)).filter(Boolean).sort()[0];
        const now = new Date();
        const y = d0 ? (+d0.slice(5, 7) >= 8 ? +d0.slice(0, 4) : +d0.slice(0, 4) - 1) : (now.getMonth() >= 8 ? now.getFullYear() : now.getFullYear() - 1);
        const ny = y + 1, feb = ((ny % 4 === 0 && ny % 100 !== 0) || ny % 400 === 0) ? 29 : 28;
        return {
            meta: META.trimester,
            isFallback: true,
            periods: [
                { id: null, number: 1, name: '1 триместр', shortName: '1 тр.', startDate: `${y}-09-01`, endDate: `${y}-11-30` },
                { id: null, number: 2, name: '2 триместр', shortName: '2 тр.', startDate: `${y}-12-01`, endDate: `${ny}-02-${feb}` },
                { id: null, number: 3, name: '3 триместр', shortName: '3 тр.', startDate: `${ny}-03-01`, endDate: `${ny}-05-31` }
            ]
        };
    }

    function matchPeriod(mark, periods) {
        if (!periods?.length) return null;
        const pid = mark.attestation_period_id ?? mark.study_period_id ?? mark.period_id;
        if (pid != null) {
            const hit = periods.find(p => p.id != null && String(p.id) === String(pid));
            if (hit) return hit;
        }
        const iso = normDate(mark.date || mark.lesson_date || mark.created_at);
        if (!iso) return null;
        return periods.find(p => p.startDate && p.endDate && iso >= p.startDate && iso <= p.endDate)
            || [...periods].reverse().find(p => p.startDate && iso >= p.startDate)
            || periods[0];
    }

    function activePeriodNum(periods, marks = []) {
        if (!periods?.length) return null;
        const today = fmtDate(new Date());
        const cur = periods.find(p => p.startDate && p.endDate && today >= p.startDate && today <= p.endDate)
            || [...periods].reverse().find(p => p.startDate && today >= p.startDate);
        if (cur) return cur.number;
        const nums = marks.map(m => matchPeriod(m, periods)?.number).filter(Boolean);
        return nums.length ? Math.max(...nums) : periods[0].number;
    }

    // === API И СБОР ДАННЫХ ===

    async function getAuth() {
        const s = typeof getMeshAuthSession === 'function' ? await getMeshAuthSession() : null;
        if (!s?.token) throw new Error('Сессионный токен не найден. Обновите страницу.');
        let pid = s.profileId || '';
        if (!pid) {
            try {
                const r = await fetch(`${getApiBase()}/api/ej/acl/v1/sessions`, {
                    method: 'POST',
                    headers: { accept: 'application/json', 'content-type': 'application/json', authorization: `Bearer ${s.token}`, 'x-mes-subsystem': 'teacherweb', 'x-mes-hostid': '9', 'x-mes-roleid': '9' },
                    body: JSON.stringify({ auth_token: s.token })
                });
                if (r.ok) {
                    const d = await r.json();
                    pid = (d.profiles?.find(p => (p.type || p.profile_type) === 'teacher') || d.profiles?.[0])?.id || '';
                }
            } catch {}
        }
        return { token: s.token, pid, aid: resolveAid(s.aid) };
    }

    async function apiGet(path, sub, signal, auth) {
        const ctrl = new AbortController();
        if (signal) {
            if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
            signal.addEventListener('abort', () => ctrl.abort(), { once: true });
        }
        try {
            const r = await fetch(path.startsWith('http') ? path : `${getApiBase()}${path}`, {
                headers: { authorization: `Bearer ${auth.token}`, 'profile-id': String(auth.pid), 'x-mes-subsystem': sub, 'x-mes-hostid': '9', 'x-mes-roleid': '9', aid: String(auth.aid), accept: 'application/json' },
                signal: ctrl.signal
            });
            return r.ok ? await r.json() : null;
        } catch {
            if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
            return null;
        }
    }

    async function loadSchedule(apsId, psId, auth, signal) {
        for (const [type, id, ep] of [['aps', apsId, 'attestation_periods_schedules'], ['ps', psId, 'periods_schedules']]) {
            if (!id) continue;
            const k = `${getApiBase()}_${auth.aid}_${type}_${id}`;
            if (schedCache.has(k)) return schedCache.get(k);
            const parsed = parsePeriods(await apiGet(`/api/ej/core/teacher/v1/${ep}/${id}`, 'journalw', signal, auth));
            if (parsed) { schedCache.set(k, parsed); return parsed; }
        }
        return null;
    }

    /** Точный подсчёт уроков в неделю: фильтр окна, исключение замен/отмен, дедупликация слотов по неделям */
    function calcWeeklyLoad(schList, groupIds, rangeFrom, rangeTo) {
        const byGroup = new Map();
        const toMon = iso => {
            const d = new Date(`${iso}T12:00:00`);
            d.setDate(d.getDate() - ((d.getDay() || 7) - 1));
            return fmtDate(d);
        };

        schList.forEach(it => {
            if (!it || it.deleted_at || it.is_canceled) return;
            const gid = Number(it.group_id);
            const iso = normDate(it.date || it.iso_date || it.lesson?.date);
            if (!gid || !iso || iso < rangeFrom || iso > rangeTo) return;
            const slot = Array.isArray(it.time) ? it.time.join(':') : String(it.study_ordinal ?? it.lesson_number ?? it.id ?? '');
            if (!byGroup.has(gid)) byGroup.set(gid, []);
            byGroup.get(gid).push({ iso, week: toMon(iso), slot, replaced: !!it.replaced });
        });

        const res = {};
        groupIds.forEach(gid => {
            const all = byGroup.get(Number(gid)) || [];
            const regular = all.filter(x => !x.replaced);
            const perWeek = new Map();
            (regular.length ? regular : all).forEach(x => {
                if (!perWeek.has(x.week)) perWeek.set(x.week, new Set());
                perWeek.get(x.week).add(`${x.iso}|${x.slot}`);
            });
            const counts = [...perWeek.values()].map(s => s.size).filter(Boolean).sort((a, b) => a - b);
            res[gid] = counts.length ? counts[Math.floor((counts.length - 1) / 2)] : 1;
        });
        return res;
    }

    async function fetchRawData(onProgress, signal) {
        const auth = await getAuth();
        onProgress?.(10, 'Запрос списка ваших классов...');
        const prof = await apiGet(`/api/ej/core/teacher/v1/teacher_profiles/${auth.pid}?with_assigned_groups=true&with_replacement_groups=true`, 'teacherweb', signal, auth);
        const gIds = [...new Set([...(prof?.assigned_group_ids || []), ...(prof?.replacement_group_ids || [])].map(Number).filter(Boolean))];
        if (!gIds.length) return { groups: [], weeklyMap: {}, savedMin: {}, pupils: {}, marks: [], groupSched: {}, catalog: { kinds: [], isMixed: false, defaultKey: 'all' } };

        onProgress?.(22, 'Загрузка групп и графиков периодов...');
        const groups = [];
        for (let i = 0; i < gIds.length; i += 50) {
            const r = await apiGet(`/api/ej/plan/teacher/v1/groups?group_ids=${gIds.slice(i, i + 50).join(',')}&academic_year_id=${auth.aid}&with_periods_schedule_id=true&per_page=100`, 'journalw', signal, auth);
            groups.push(...(Array.isArray(r) ? r : (r?.groups || [])));
        }

        // Уникальные графики аттестационных периодов
        const pairs = new Map();
        const getPair = g => {
            const aps = g.attestation_periods_schedule_id || g.attestation_period_schedule_id || '';
            const ps = g.periods_schedule_id || g.study_periods_schedule_id || '';
            return { aps, ps, key: `${aps}|${ps}` };
        };
        groups.forEach(g => {
            const p = getPair(g);
            if (p.aps || p.ps) pairs.set(p.key, { ...p, cnt: (pairs.get(p.key)?.cnt || 0) + 1 });
        });

        const resolved = new Map();
        let primarySched = null, maxCnt = -1;
        for (const p of pairs.values()) {
            const s = await loadSchedule(p.aps, p.ps, auth, signal);
            if (s) {
                resolved.set(p.key, s);
                if (p.cnt > maxCnt) { maxCnt = p.cnt; primarySched = s; }
            }
        }
        if (!primarySched) {
            const list = await apiGet(`/api/ej/core/teacher/v1/attestation_periods_schedules?academic_year_id=${auth.aid}`, 'journalw', signal, auth);
            for (const it of (Array.isArray(list) ? list : (list?.attestation_periods_schedules || list?.data || []))) {
                if ((primarySched = parsePeriods(it))) break;
            }
        }

        onProgress?.(44, 'Определение недельной нагрузки...');
        const now = new Date();
        const dFrom = new Date(now); dFrom.setDate(now.getDate() - ((now.getDay() || 7) - 1));
        const dTo = new Date(dFrom); dTo.setDate(dFrom.getDate() + 13);
        const wFrom = fmtDate(dFrom), wTo = fmtDate(dTo);

        const schRaw = await apiGet(`/api/ej/plan/teacher/v1/schedule_items?academic_year_id=${auth.aid}&teacher_id=${auth.pid}&from=${wFrom}&to=${wTo}&with_lesson_info=true&page=1&per_page=400&original=true`, 'journalw', signal, auth);
        const weeklyMap = calcWeeklyLoad(Array.isArray(schRaw) ? schRaw : (schRaw?.schedule_items || []), gIds, wFrom, wTo);

        const store = await new Promise(r => chrome.storage.local.get(['activeTeacher', 'profiles'], r));
        const activeT = (typeof getMeshActiveTeacher === 'function' ? getMeshActiveTeacher(store) : store?.activeTeacher) || 'default';
        const savedMin = store?.profiles?.[activeT]?.classMinMarks || {};

        onProgress?.(60, 'Загрузка списка учеников...');
        const sIds = [...new Set(groups.flatMap(g => (g.student_ids || []).map(Number)))];
        const pupils = {};
        for (let i = 0; i < sIds.length; i += 60) {
            const r = await apiGet(`/api/ej/core/teacher/v1/split_chat/get_profile_full_name?profile_ids=${sIds.slice(i, i + 60).join(',')}`, 'teacherweb', signal, auth).catch(() => []);
            (Array.isArray(r) ? r : []).forEach(p => { pupils[p.id || p.profile_id] = p.full_name || `${p.last_name || ''} ${p.first_name || ''}`.trim(); });
        }

        onProgress?.(76, 'Загрузка оценок по всем группам...');
        const marks = [];
        for (let i = 0; i < gIds.length; i += 40) {
            const chunk = gIds.slice(i, i + 40).join(',');
            for (let page = 1; ; page++) {
                const r = await apiGet(`/api/ej/core/teacher/v1/marks?group_ids=${chunk}&per_page=1000&page=${page}`, 'journalw', signal, auth);
                if (!Array.isArray(r) || !r.length) break;
                r.forEach(m => { if (!m.deleted_by && !m.deleted_at) marks.push(m); });
                if (r.length < 1000) break;
                await sleep(120);
            }
        }

        const fb = primarySched || fallbackPeriods(marks);
        const groupSched = {};
        const kindsMap = new Map();
        groups.forEach(g => {
            const s = resolved.get(getPair(g).key) || fb;
            groupSched[g.id] = s;
            const k = s.meta.kind;
            if (!kindsMap.has(k)) kindsMap.set(k, { kind: k, meta: s.meta, isFallback: s.isFallback, groupCount: 0, pMap: new Map() });
            const e = kindsMap.get(k);
            e.groupCount++;
            if (!s.isFallback) e.isFallback = false;
            s.periods.forEach(p => { if (!e.pMap.has(p.number)) e.pMap.set(p.number, { ...p }); });
        });

        const kinds = [...kindsMap.values()]
            .map(e => ({ ...e, periods: [...e.pMap.values()].sort((a, b) => a.number - b.number) }))
            .sort((a, b) => (KIND_ORDER[a.kind] || 9) - (KIND_ORDER[b.kind] || 9));
        const isMixed = kinds.length > 1;
        const defaultKey = isMixed ? 'current' : (kinds.length === 1 ? `${kinds[0].kind}:${activePeriodNum(kinds[0].periods, marks) || 1}` : 'all');

        return { groups, weeklyMap, savedMin, pupils, marks, groupSched, catalog: { kinds, isMixed, defaultKey } };
    }

    /** Синхронный пересчёт таблицы под выбранный период (0 запросов к API) */
    function computeDebtors(raw, periodKey) {
        const { groups, weeklyMap, savedMin, pupils, marks, groupSched, catalog } = raw;
        const today = fmtDate(new Date());
        const [reqKind, reqNumStr] = (periodKey !== 'all' && periodKey !== 'current') ? periodKey.split(':') : [null, null];
        const reqNum = Number(reqNumStr);

        const marksByGroup = new Map();
        marks.forEach(m => {
            const gid = Number(m.group_id);
            if (!marksByGroup.has(gid)) marksByGroup.set(gid, []);
            marksByGroup.get(gid).push(m);
        });

        const debtors = [], usedNames = new Set();
        let totalGroups = 0, skippedGroups = 0, totalStudents = 0, periodMarksCount = 0, futureInfo = null;

        groups.forEach(g => {
            const s = groupSched[g.id];
            const gMarksAll = marksByGroup.get(Number(g.id)) || [];
            let target = null, pLabel = 'Весь год', pFull = 'Весь учебный год';

            if (periodKey === 'current') {
                const n = activePeriodNum(s?.periods, gMarksAll);
                target = s?.periods?.find(p => p.number === n) || s?.periods?.[0] || null;
            } else if (reqKind) {
                if (s?.meta.kind !== reqKind) { skippedGroups++; return; }
                target = s.periods.find(p => p.number === reqNum) || null;
                if (!target) { skippedGroups++; return; }
            }

            if (target) {
                pLabel = target.shortName; pFull = target.name; usedNames.add(target.name);
                if (target.startDate > today && !futureInfo) futureInfo = { name: target.name, startDate: target.startDate };
            }

            totalGroups++;
            const gMarks = target ? gMarksAll.filter(m => matchPeriod(m, s.periods)?.number === target.number) : gMarksAll;
            periodMarksCount += gMarks.length;

            const byStu = new Map();
            gMarks.forEach(m => {
                const sid = Number(m.student_profile_id);
                if (!byStu.has(sid)) byStu.set(sid, []);
                byStu.get(sid).push(m);
            });

            const rawName = (g.short_name || g.name || '').trim();
            const clsName = g.class_unit_name?.trim() || rawName.match(/\b\d{1,2}[-_ ]?[А-Яа-яA-Za-z]?\d*\b/)?.[0].replace('_', '-').replace(/\s+/g, '') || rawName || `Группа ${g.id}`;
            const subject = g.subject_name || g.name || 'Предмет';
            const weekly = weeklyMap[g.id] || 1;
            const hasSaved = savedMin[g.id] !== undefined;
            const minMarks = hasSaved ? Number(savedMin[g.id]) : (weekly === 1 ? 3 : 5);
            const minHint = hasSaved ? `Задано в журнале: мин. ${minMarks} (по расписанию: ${weekly} ур./нед)` : `По расписанию: ${weekly} ур./нед → мин. ${minMarks} оц.`;

            const sIds = g.student_ids || [];
            totalStudents += sIds.length;

            sIds.forEach(sid => {
                const id = Number(sid);
                const nums = (byStu.get(id) || []).filter(m => !isNaN(parseInt(m.name, 10)))
                    .sort((a, b) => normDate(a.date || a.lesson_date).localeCompare(normDate(b.date || b.lesson_date)));
                let wSum = 0, wTot = 0;
                nums.forEach(x => { const w = Number(x.weight) || 1; wSum += parseInt(x.name, 10) * w; wTot += w; });
                const avg = wTot > 0 ? wSum / wTot : null;
                const isTwo = avg !== null && Number(avg.toFixed(2)) <= 2.5;
                const isLow = nums.length < minMarks;

                if (isTwo || isLow) {
                    debtors.push({
                        name: pupils[id] || `Ученик ID ${id}`,
                        className: clsName,
                        clsKey: parseClassKey(clsName),
                        subject,
                        marksCount: nums.length,
                        minMarks,
                        minHint,
                        avg,
                        marksStr: nums.map(x => `${x.name}${SUPS[x.weight || 1] ?? `^${x.weight}`}`).join(' ') || 'нет оценок',
                        isTwo,
                        isLow,
                        pLabel,
                        pFull
                    });
                }
            });
        });

        debtors.sort((a, b) => cmpClasses(a.clsKey, b.clsKey) || a.name.localeCompare(b.name, 'ru') || a.subject.localeCompare(b.subject, 'ru'));

        let summary = 'Весь учебный год', dates = '';
        if (periodKey === 'current') {
            summary = usedNames.size ? `Текущий (${[...usedNames].join(' / ')})` : 'Текущий период';
        } else if (reqKind) {
            const p = catalog.kinds.find(k => k.kind === reqKind)?.periods.find(x => x.number === reqNum);
            if (p) { summary = p.name; if (p.startDate && p.endDate) dates = `${ruDate(p.startDate)} — ${ruDate(p.endDate)}`; }
        }

        return { debtors, totalGroups, skippedGroups, totalStudents, summary, dates, futureInfo: periodMarksCount === 0 ? futureInfo : null };
    }

    // === UI МОДАЛЬНОГО ОКНА ===

    function ensureStyles() {
        if (document.getElementById('msh-deb-css')) return;
        const st = document.createElement('style');
        st.id = 'msh-deb-css';
        st.textContent = `
            .msh-deb-chip,.msh-deb-pchip{padding:4px 10px;border-radius:9999px;font-size:11.5px;cursor:pointer;transition:.15s;user-select:none;white-space:nowrap}
            .msh-deb-chip{font-weight:600;border:1px solid #e2e8f0;background:#fff;color:#475569}
            .msh-deb-chip:hover{background:#f8fafc;border-color:#cbd5e1}
            .msh-deb-pchip{font-weight:700;border:1px solid #fecdd3;background:#fff1f2;color:#be123c}
            .msh-deb-pchip:hover{background:#ffe4e6;border-color:#fb7185}
            .msh-deb-chip.active,.msh-deb-pchip.active{background:#e11d48!important;color:#fff!important;border-color:#e11d48!important;box-shadow:0 2px 6px rgba(225,29,72,.25)}
            .msh-deb-sep{width:1px;height:18px;background:#e2e8f0;margin:0 2px}
            .msh-deb-pill{display:inline-flex;align-items:center;justify-content:center;min-width:44px;height:24px;padding:0 6px;border-radius:6px;font-weight:800;font-size:12px}
            .msh-deb-tbl{width:100%;border-collapse:separate;border-spacing:0;font-size:12.5px}
            .msh-deb-tbl th{background:#f8fafc;color:#475569;font-weight:700;padding:8px;border-bottom:2px solid #e2e8f0;text-align:left;position:sticky;top:0;z-index:10;white-space:nowrap;box-shadow:inset 0 -2px 0 #cbd5e1}
            .msh-deb-tbl td{padding:6px 8px;border-bottom:1px solid #f1f5f9;color:#1e293b;white-space:nowrap;vertical-align:middle}
            .msh-deb-tbl tbody tr:hover td{background:#f8fafc}
        `;
        document.head.appendChild(st);
    }

    function openDebtorsModal() {
        document.querySelectorAll('.mshhlpr-modal-overlay').forEach(el => el.remove());
        ensureStyles();

        const ov = document.createElement('div');
        ov.className = 'mshhlpr-modal-overlay';
        ov.innerHTML = `
            <div class="mshhlpr-modal-content" style="width:min(1180px,96vw);max-width:98vw;height:88vh;display:flex;flex-direction:column;overflow:hidden;background:#fff;border-radius:12px;box-shadow:0 20px 40px rgba(0,0,0,.25)">
                <div class="mshhlpr-modal-header" style="flex-shrink:0;padding:12px 20px;background:linear-gradient(135deg,#e11d48,#be123c)!important;display:flex;align-items:center;justify-content:space-between">
                    <div style="display:flex;align-items:center;gap:10px">
                        <span style="font-size:18px">⚠️</span>
                        <div>
                            <div style="font-size:15px;font-weight:800;color:#fff">Двоечники и мало оценок для аттестации</div>
                            <div id="msh-deb-sub" style="font-size:11.5px;color:rgba(255,255,255,.88)">Аудит успеваемости в ваших учебных классах</div>
                        </div>
                    </div>
                    <button class="mshhlpr-modal-close" style="color:#fff;background:none;border:none;font-size:22px;cursor:pointer;line-height:1">&times;</button>
                </div>
                <div id="msh-deb-body" style="flex:1;display:flex;flex-direction:column;overflow:hidden;background:#f8fafc"></div>
            </div>`;
        document.body.appendChild(ov);

        let abortCtrl = null, savedPeriodKey = null;
        const close = () => { abortCtrl?.abort(); ov.remove(); };
        ov.querySelector('.mshhlpr-modal-close').onclick = close;
        ov.onclick = e => e.target === ov && close();

        const body = ov.querySelector('#msh-deb-body');
        const subEl = ov.querySelector('#msh-deb-sub');

        const load = async () => {
            abortCtrl?.abort();
            abortCtrl = new AbortController();
            body.innerHTML = `
                <div style="display:flex;flex-direction:column;align-items:center;justify-content:center;height:100%;gap:12px">
                    <div class="mshhlpr-loader-icon" style="font-size:28px">⏳</div>
                    <div id="msh-deb-t" style="font-size:14px;font-weight:700;color:#e11d48">Подготовка к анализу...</div>
                    <div style="width:260px;height:8px;background:#e2e8f0;border-radius:99px;overflow:hidden">
                        <div id="msh-deb-b" style="width:10%;height:100%;background:#e11d48;transition:width .2s"></div>
                    </div>
                </div>`;
            const tEl = body.querySelector('#msh-deb-t'), bEl = body.querySelector('#msh-deb-b');
            try {
                const raw = await fetchRawData((p, txt) => { if (bEl) bEl.style.width = `${p}%`; if (tEl) tEl.textContent = txt; }, abortCtrl.signal);
                if (raw && !abortCtrl.signal.aborted) {
                    renderView(body, subEl, raw, savedPeriodKey, pk => { savedPeriodKey = pk; }, load);
                }
            } catch (e) {
                if (e.name !== 'AbortError') body.innerHTML = `<div style="padding:40px;text-align:center;color:#dc2626;font-weight:700">❌ Ошибка: ${esc(e.message)}</div>`;
            }
        };
        load();
    }

    function renderView(box, subEl, raw, initPeriod, onPeriodSave, onReload) {
        const { kinds, isMixed, defaultKey } = raw.catalog;
        const validKey = k => k === 'all' || (k === 'current' && isMixed) || kinds.some(x => k?.startsWith(`${x.kind}:`) && x.periods.some(p => `${x.kind}:${p.number}` === k));
        let periodKey = validKey(initPeriod) ? initPeriod : defaultKey;
        let filter = 'all', selClass = 'all', res = null;

        box.innerHTML = `
            <div style="display:flex;flex-direction:column;height:100%;overflow:hidden">
                <div id="msh-deb-pbar" style="background:#fff;border-bottom:1px solid #e2e8f0;padding:8px 18px;display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;flex-shrink:0">
                    <div id="msh-deb-pchips" style="display:flex;align-items:center;gap:6px;flex-wrap:wrap"></div>
                    <div id="msh-deb-pdates" style="font-size:11.5px;color:#64748b;font-weight:600"></div>
                </div>
                <div style="background:#fff;border-bottom:1px solid #e2e8f0;padding:10px 18px;display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;flex-shrink:0">
                    <div id="msh-deb-fchips" style="display:flex;align-items:center;gap:6px;flex-wrap:wrap"></div>
                    <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
                        <span style="font-size:12px;color:#64748b;font-weight:700">Класс:</span>
                        <select id="msh-deb-cls" class="mshhlpr-select" style="height:32px;font-size:12px;font-weight:700;width:auto;min-width:110px"></select>
                        <button id="msh-deb-copy" class="mshhlpr-universal-toggle-btn mshhlpr-compact-toggle" style="background:#4f46e5!important;height:32px;padding:0 12px;border:none!important;border-radius:6px!important;cursor:pointer">
                            <span class="mshhlpr-universal-toggle-text" style="color:#fff!important;font-weight:700;font-size:12px">📋 Скопировать список</span>
                        </button>
                        <button id="msh-deb-reload" title="Обновить данные с сервера" style="width:32px;height:32px;border:1px solid #cbd5e1;border-radius:6px;background:#fff;cursor:pointer;font-size:15px">🔄</button>
                    </div>
                </div>
                <div id="msh-deb-warn" style="display:none;background:#fffbeb;border-bottom:1px solid #fde68a;padding:7px 18px;font-size:12px;color:#92400e;font-weight:600;flex-shrink:0"></div>
                <div style="flex:1;overflow:auto">
                    <table class="msh-deb-tbl">
                        <thead><tr>
                            <th style="width:34px;text-align:center">№</th>
                            <th style="width:62px;text-align:center">Класс</th>
                            <th style="min-width:180px">ФИО ученика</th>
                            <th style="min-width:135px">Предмет</th>
                            <th style="width:74px;text-align:center">Ср. балл</th>
                            <th style="width:78px;text-align:center">Оценок</th>
                            <th style="min-width:120px">Текущие оценки</th>
                            <th>Статус / Причина</th>
                        </tr></thead>
                        <tbody id="msh-deb-tb"></tbody>
                    </table>
                </div>
                <div style="background:#fff;border-top:1px solid #e2e8f0;padding:8px 18px;display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;font-size:12px;color:#64748b;flex-shrink:0">
                    <div id="msh-deb-foot"></div>
                    <div id="msh-deb-cnt"></div>
                </div>
            </div>`;

        const $ = s => box.querySelector(s);
        const [pBar, pChips, pDates, fChips, clsSel, copyBtn, reloadBtn, warnEl, tbody, footEl, cntEl] =
            ['#msh-deb-pbar', '#msh-deb-pchips', '#msh-deb-pdates', '#msh-deb-fchips', '#msh-deb-cls', '#msh-deb-copy', '#msh-deb-reload', '#msh-deb-warn', '#msh-deb-tb', '#msh-deb-foot', '#msh-deb-cnt'].map($);

        const getFiltered = () => res.debtors.filter(d =>
            (selClass === 'all' || d.className === selClass) &&
            (filter === 'all' || (filter === 'two' && d.isTwo) || (filter === 'low' && d.isLow) || (filter === 'both' && d.isTwo && d.isLow))
        );

        function renderRows() {
            const list = getFiltered();
            const showTag = isMixed && periodKey === 'current';
            cntEl.innerHTML = `Показано: <b>${list.length}</b> из ${res.debtors.length}`;
            if (!list.length) {
                tbody.innerHTML = `<tr><td colspan="8" style="text-align:center;padding:40px;color:#15803d;background:#f0fdf4">
                    <div style="font-size:34px;margin-bottom:6px">🎉</div>
                    <div style="font-size:15px;font-weight:700">Отлично! Проблемных учеников не найдено.</div>
                    <div style="font-size:12px;color:#64748b;margin-top:4px">Период: ${esc(res.summary)}</div>
                </td></tr>`;
                return;
            }
            tbody.innerHTML = list.map((st, i) => {
                const c = getMarkStyle(st.avg);
                const tag = showTag ? ` <span style="font-size:10px;font-weight:700;background:#fff1f2;color:#be123c;border:1px solid #fecdd3;padding:1px 5px;border-radius:4px" title="${esc(st.pFull)}">${esc(st.pLabel)}</span>` : '';
                return `<tr>
                    <td style="text-align:center;color:#64748b;font-weight:600">${i + 1}</td>
                    <td style="text-align:center"><span class="mshhlpr-badge" style="background:#ede9fe;color:#6d28d9;font-weight:800;font-size:12px;padding:2px 6px">${esc(st.className)}</span></td>
                    <td style="font-weight:700">${esc(st.name)}</td>
                    <td style="color:#475569;font-weight:600">${esc(st.subject)}${tag}</td>
                    <td style="text-align:center"><span class="msh-deb-pill" style="background:${c.bg};color:${c.color};border:1px solid ${c.border}">${c.text}</span></td>
                    <td style="text-align:center;font-weight:700;cursor:help;color:${st.isLow ? '#c2410c' : '#15803d'}" title="${esc(st.minHint)}">${st.marksCount} / ${st.minMarks}</td>
                    <td style="font-family:'Segoe UI',monospace;color:#334155">${esc(st.marksStr)}</td>
                    <td>${st.isTwo ? '<span class="mshhlpr-badge" style="background:#fee2e2;color:#b91c1c;font-weight:700;margin-right:4px">🚨 Выходит 2</span>' : ''}${st.isLow ? `<span class="mshhlpr-badge" style="background:#ffedd5;color:#c2410c;font-weight:700">⚠️ Мало оценок (${st.marksCount}/${st.minMarks})</span>` : ''}</td>
                </tr>`;
            }).join('');
        }

        function refreshPeriod() {
            res = computeDebtors(raw, periodKey);
            onPeriodSave?.(periodKey);

            // Панель периодов
            pBar.style.display = kinds.length ? 'flex' : 'none';
            const chipBtn = (k, lbl, tip) => `<button type="button" class="msh-deb-pchip ${periodKey === k ? 'active' : ''}" data-p="${esc(k)}" title="${esc(tip)}">${esc(lbl)}</button>`;
            const pHtml = [`<span style="font-size:12px;font-weight:700;color:#64748b">🗓️ Период:</span>`];
            if (isMixed) pHtml.push(chipBtn('current', '⚡ Текущий', 'Для каждого класса выбран его активный период'), '<span class="msh-deb-sep"></span>');
            kinds.forEach((k, idx) => {
                if (isMixed && idx > 0) pHtml.push('<span class="msh-deb-sep"></span>');
                k.periods.forEach(p => {
                    const rng = p.startDate && p.endDate ? ` (${ruDate(p.startDate)} — ${ruDate(p.endDate)})` : '';
                    pHtml.push(chipBtn(`${k.kind}:${p.number}`, isMixed ? p.shortName : p.name, p.name + rng + (isMixed ? ` • ${k.meta.plural}` : '')));
                });
            });
            if (isMixed) pHtml.push('<span class="msh-deb-sep"></span>');
            pHtml.push(chipBtn('all', 'Весь год', 'Все оценки за учебный год'));
            pChips.innerHTML = pHtml.join('');

            subEl.textContent = `Аудит успеваемости • ${res.summary}${res.dates ? ` (${res.dates})` : ''}`;
            pDates.textContent = res.dates ? `📅 ${res.dates}` : (periodKey === 'all' ? '📅 Весь учебный год' : '');
            warnEl.style.display = res.futureInfo ? 'block' : 'none';
            if (res.futureInfo) warnEl.textContent = `ℹ️ Период «${res.futureInfo.name}» начинается ${ruDate(res.futureInfo.startDate)} — оценки ещё не выставлялись.`;

            // Фильтры категорий
            const d = res.debtors, two = d.filter(x => x.isTwo).length, low = d.filter(x => x.isLow).length, both = d.filter(x => x.isTwo && x.isLow).length;
            if (filter === 'both' && !both) filter = 'all';
            fChips.innerHTML =
                `<div class="msh-deb-chip ${filter === 'all' ? 'active' : ''}" data-f="all">Все (${d.length})</div>` +
                `<div class="msh-deb-chip ${filter === 'two' ? 'active' : ''}" data-f="two" style="color:#b91c1c;border-color:#fecaca">🚨 Выходит 2 (${two})</div>` +
                `<div class="msh-deb-chip ${filter === 'low' ? 'active' : ''}" data-f="low" style="color:#c2410c;border-color:#fed7aa">⚠️ Мало оценок (${low})</div>` +
                (both ? `<div class="msh-deb-chip ${filter === 'both' ? 'active' : ''}" data-f="both" style="color:#991b1b;border-color:#f87171">🚨+⚠️ Оба условия (${both})</div>` : '');

            // Фильтр классов
            const classes = [...new Set(d.map(x => x.className))].sort((a, b) => cmpClasses(parseClassKey(a), parseClassKey(b)));
            if (selClass !== 'all' && !classes.includes(selClass)) selClass = 'all';
            clsSel.innerHTML = `<option value="all"${selClass === 'all' ? ' selected' : ''}>Все классы</option>` +
                classes.map(c => `<option value="${esc(c)}"${selClass === c ? ' selected' : ''}>${esc(c)}</option>`).join('');

            footEl.innerHTML = `Проверено групп: <b>${res.totalGroups}</b>${res.skippedGroups ? ` <span style="color:#94a3b8">(+${res.skippedGroups} др. системы)</span>` : ''} | Учеников: <b>${res.totalStudents}</b> | Период: <b>${esc(res.summary)}</b>`;
            renderRows();
        }

        pChips.onclick = e => { const b = e.target.closest('.msh-deb-pchip'); if (b && b.dataset.p !== periodKey) { periodKey = b.dataset.p; refreshPeriod(); } };
        fChips.onclick = e => { const c = e.target.closest('.msh-deb-chip'); if (c) { filter = c.dataset.f; fChips.querySelectorAll('.msh-deb-chip').forEach(x => x.classList.toggle('active', x.dataset.f === filter)); renderRows(); } };
        clsSel.onchange = () => { selClass = clsSel.value; renderRows(); };
        reloadBtn.onclick = onReload;
        copyBtn.onclick = () => {
            const list = getFiltered();
            if (!list.length) return alert('Список пуст для копирования!');
            const showTag = isMixed && periodKey === 'current';
            const text = list.map(st => {
                const r = [];
                if (st.isTwo) r.push(`выходит 2 (ср. ${st.avg.toFixed(2)})`);
                if (st.isLow) r.push(`мало оценок (${st.marksCount} из ${st.minMarks})`);
                return `${st.className}\t${st.name}\t${st.subject}${showTag ? ` [${st.pLabel}]` : ''} (${r.join(', ')})`;
            }).join('\n');
            navigator.clipboard.writeText(text).then(() => {
                const sp = copyBtn.querySelector('span'), orig = sp.textContent;
                sp.textContent = `✅ Скопировано (${list.length})!`;
                setTimeout(() => { sp.textContent = orig; }, 1800);
            }).catch(() => alert('Не удалось скопировать в буфер обмена.'));
        };

        refreshPeriod();
    }

    function injectDebtorsButton() {
        if (location.pathname.replace(/\/$/, '') !== TARGET_PATH) { document.getElementById(BTN_ID)?.remove(); return; }
        const aside = document.querySelector('aside.rUlQ9EWlNWIMbbZh.Et14spNe2tEZiyY3, aside:has(button[data-test-id="schoolButtonChoice"]), aside:has(button[data-test-component="schoolButtonChoice"])');
        if (!aside || document.getElementById(BTN_ID)) return;

        const btn = document.createElement('button');
        btn.id = BTN_ID;
        btn.type = 'button';
        btn.className = 'mshhlpr-universal-toggle-btn mshhlpr-compact-toggle';
        btn.style.cssText = 'background:linear-gradient(135deg,#e11d48,#be123c)!important;margin-right:6px!important;flex-shrink:0!important;cursor:pointer!important;';
        btn.innerHTML = '<span class="mshhlpr-universal-toggle-text" style="color:#fff!important;">⚠️ Двоечники и мало оценок</span>';
        btn.onclick = e => { e.preventDefault(); e.stopPropagation(); openDebtorsModal(); };

        const marksBtn = document.getElementById('mesh-marks-analytics-btn');
        marksBtn ? marksBtn.after(btn) : aside.prepend(btn);
    }

    window.initDebtorsHelper = () => {
        let scheduled = false;
        new MutationObserver(() => {
            if (!scheduled) { scheduled = true; requestAnimationFrame(() => { injectDebtorsButton(); scheduled = false; }); }
        }).observe(document.body, { childList: true, subtree: true });
        injectDebtorsButton();
    };

    window.openDebtorsModal = openDebtorsModal;
})();
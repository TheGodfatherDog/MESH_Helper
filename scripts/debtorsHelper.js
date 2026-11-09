// scripts/debtorsHelper.js

(() => {
    'use strict';

    const getApiBase = () => (typeof getMeshApiBase === "function" ? getMeshApiBase() : (typeof window !== 'undefined' && window.getMeshApiBase ? window.getMeshApiBase() : (typeof window !== 'undefined' ? window.location.origin : 'https://authedu.mosreg.ru')));

    const LOG = '[МЭШ Помогатор][DebtorsHelper]:';
    const BTN_ID = 'mesh-debtors-btn';
    const TARGET_PATH = '/teacher/study-process/journal/my';

    const sups = { '1': '', '2': '²', '3': '³', '4': '⁴', '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹' };
    const getSup = w => sups[String(w)] ?? `^${w}`;
    const sleep = ms => new Promise(r => setTimeout(r, ms));

    const parseClassSortKey = cls => {
        if (!cls) return { grade: 999, sub: 999, letter: '' };
        const str = String(cls).trim();
        const m = str.match(/^(\d+)(?:[-_ ]*(\d+))?\s*([а-яА-Яa-zA-Z]*)/);
        if (m) {
            return {
                grade: parseInt(m[1], 10),
                sub: m[2] ? parseInt(m[2], 10) : 0,
                letter: (m[3] || '').trim().toLowerCase()
            };
        }
        return { grade: 999, sub: 999, letter: str.toLowerCase() };
    };

    const getMarkColor = avg => {
        if (avg === null || isNaN(avg)) return { bg: '#f1f5f9', color: '#64748b', border: '#e2e8f0', text: '—' };
        if (avg >= 4.5) return { bg: '#dcfce7', color: '#15803d', border: '#bbf7d0', text: avg.toFixed(2) };
        if (avg >= 3.5) return { bg: '#e0f2fe', color: '#0369a1', border: '#bae6fd', text: avg.toFixed(2) };
        if (avg >= 2.5) return { bg: '#fef3c7', color: '#b45309', border: '#fde68a', text: avg.toFixed(2) };
        return { bg: '#fee2e2', color: '#b91c1c', border: '#fecaca', text: avg.toFixed(2) };
    };

    async function getAuth() {
        const auth = (typeof getMeshAuthSession === 'function') ? await getMeshAuthSession() : null;
        let token = auth?.token, profileId = auth?.profileId, aid = auth?.aid;
        if (!token) throw new Error('Сессионный токен не найден. Обновите страницу.');

        if (!profileId) {
            try {
                const r = await fetch(`${getApiBase()}/api/ej/acl/v1/sessions`, {
                    method: "POST",
                    headers: {
                        "accept": "application/json",
                        "content-type": "application/json",
                        "authorization": `Bearer ${token}`,
                        "x-mes-subsystem": "teacherweb",
                        "x-mes-hostid": "9",
                        "x-mes-roleid": "9"
                    },
                    body: JSON.stringify({ auth_token: token })
                });
                if (r.ok) {
                    const d = await r.json();
                    const t = d.profiles?.find(p => p.type === 'teacher' || p.profile_type === 'teacher') || d.profiles?.[0];
                    profileId = t?.id || "";
                }
            } catch (e) {}
        }

        const aidNum = Number(aid);
        return {
            token: token,
            pid: profileId || "",
            aid: (!isNaN(aidNum) && aidNum > 0 && aidNum < 100) ? aidNum : 14
        };
    }

    async function apiGet(url, sub = 'journalw', signal = null) {
        const auth = await getAuth();
        const apiBase = getApiBase();
        const resolvedUrl = url.startsWith('http') ? url.replace('${getApiBase()}', apiBase) : `${apiBase}${url.startsWith('/') ? '' : '/'}${url}`;
        const ctrl = new AbortController();
        if (signal) {
            if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
            signal.addEventListener('abort', () => ctrl.abort(), { once: true });
        }
        try {
            const r = await fetch(resolvedUrl, {
                headers: {
                    "authorization": `Bearer ${auth.token}`,
                    "profile-id": String(auth.pid),
                    "x-mes-subsystem": sub,
                    "x-mes-hostid": "9",
                    "x-mes-roleid": "9",
                    "aid": String(auth.aid),
                    "accept": "application/json"
                },
                signal: ctrl.signal
            });
            return r.ok ? await r.json() : null;
        } catch (e) {
            if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
            return null;
        }
    }

    /** Сбор и аудит всех групп учителя */
    async function auditMyDebtors(onProgress = null, signal = null) {
        const auth = await getAuth();

        onProgress?.(10, 'Запрос списка ваших классов и групп...');
        const prof = await apiGet(`${getApiBase()}/api/ej/core/teacher/v1/teacher_profiles/${auth.pid}?with_assigned_groups=true&with_replacement_groups=true`, 'teacherweb', signal);
        const allGroupIds = [...new Set([...(prof?.assigned_group_ids || []), ...(prof?.replacement_group_ids || [])].map(Number).filter(Boolean))];

        if (!allGroupIds.length) {
            return { debtors: [], totalGroups: 0, totalStudents: 0 };
        }

        onProgress?.(25, 'Загрузка метаданных учебных групп...');
        const groups = [];
        for (let i = 0; i < allGroupIds.length; i += 50) {
            if (signal?.aborted) return null;
            const chunk = allGroupIds.slice(i, i + 50);
            const gRes = await apiGet(`${getApiBase()}/api/ej/plan/teacher/v1/groups?group_ids=${chunk.join(',')}&academic_year_id=${auth.aid}&per_page=100`, 'journalw', signal);
            const list = Array.isArray(gRes) ? gRes : (gRes?.groups || []);
            groups.push(...list);
        }

        onProgress?.(40, 'Определение недельной нагрузки (расписания)...');
        const now = new Date();
        const dFrom = new Date(now); dFrom.setDate(now.getDate() - ((now.getDay() || 7) - 1));
        const dTo = new Date(dFrom); dTo.setDate(dFrom.getDate() + 13);
        const fmt = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

        const schRaw = await apiGet(`${getApiBase()}/api/ej/plan/teacher/v1/schedule_items?academic_year_id=${auth.aid}&teacher_id=${auth.pid}&from=${fmt(dFrom)}&to=${fmt(dTo)}&original=true&per_page=300`, 'journalw', signal);
        const schList = Array.isArray(schRaw) ? schRaw : (schRaw?.schedule_items || []);

        const groupLessonsPerWeek = {};
        allGroupIds.forEach(gid => {
            const count = schList.filter(it => Number(it.group_id) === Number(gid)).length;
            groupLessonsPerWeek[gid] = Math.max(1, Math.round(count / 2));
        });

        // Проверяем сохраненные пользователем настройки валидатора оценок
        const sStore = await new Promise(r => chrome.storage.local.get(['activeTeacher', 'profiles'], r));
        const activeT = (typeof getMeshActiveTeacher === 'function' ? getMeshActiveTeacher(sStore) : sStore?.activeTeacher) || 'default';
        const savedCustomMin = sStore?.profiles?.[activeT]?.classMinMarks || {};

        onProgress?.(55, 'Получение списков учеников...');
        const allStudentIds = new Set();
        groups.forEach(g => {
            (g.student_ids || []).forEach(sid => allStudentIds.add(Number(sid)));
        });

        const sIdArr = Array.from(allStudentIds);
        const pupilsMap = {};
        for (let i = 0; i < sIdArr.length; i += 60) {
            if (signal?.aborted) return null;
            const chunk = sIdArr.slice(i, i + 60);
            const nRes = await apiGet(`${getApiBase()}/api/ej/core/teacher/v1/split_chat/get_profile_full_name?profile_ids=${chunk.join(',')}`, 'teacherweb', signal).catch(() => []);
            (Array.isArray(nRes) ? nRes : []).forEach(p => {
                pupilsMap[p.id || p.profile_id] = p.full_name || `${p.last_name || ''} ${p.first_name || ''}`.trim();
            });
        }

        onProgress?.(70, 'Загрузка текущих оценок по всем группам...');
        let allMarks = [];
        let page = 1;
        while (true) {
            if (signal?.aborted) return null;
            const mRaw = await apiGet(`${getApiBase()}/api/ej/core/teacher/v1/marks?group_ids=${allGroupIds.join(',')}&per_page=1000&page=${page}`, 'journalw', signal);
            if (!Array.isArray(mRaw) || mRaw.length === 0) break;
            allMarks = allMarks.concat(mRaw.filter(m => !m.deleted_by));
            if (mRaw.length < 1000) break;
            page++;
            await sleep(150);
        }

        onProgress?.(90, 'Анализ успеваемости и выявление рисков...');
        const debtors = [];
        let totalPupilsCount = 0;

        groups.forEach(g => {
            const rawName = (g.short_name || g.name || '').trim();
            const mCls = rawName.match(/\b\d{1,2}[-_ ]?[А-Яа-яA-Za-z]?\d*\b/);
            const clsName = g.class_unit_name?.trim() || (mCls ? mCls[0].replace('_', '-').replace(/\s+/g, '') : (rawName || `Группа ${g.id}`));
            const subject = g.subject_name || g.name || 'Предмет';

            const weekly = groupLessonsPerWeek[g.id] || 1;
            // 3 оценки если 1 урок в неделю, 5 оценок если 2 и более (или сохраненная настройка)
            const minMarks = savedCustomMin[g.id] !== undefined ? Number(savedCustomMin[g.id]) : (weekly === 1 ? 3 : 5);

            const studentIds = g.student_ids || [];
            totalPupilsCount += studentIds.length;

            studentIds.forEach(sid => {
                const sIdNum = Number(sid);
                const sName = pupilsMap[sIdNum] || `Ученик ID ${sIdNum}`;

                const myMarks = allMarks.filter(m => Number(m.group_id) === Number(g.id) && Number(m.student_profile_id) === sIdNum);
                const numMarks = myMarks.filter(m => !isNaN(parseInt(m.name)));
                numMarks.sort((a, b) => (a.date || '').localeCompare(b.date || ''));

                let wSum = 0, wTotal = 0;
                numMarks.forEach(x => {
                    const val = parseInt(x.name), w = Number(x.weight) || 1;
                    wSum += val * w;
                    wTotal += w;
                });

                const marksCount = numMarks.length;
                const avg = wTotal > 0 ? (wSum / wTotal) : null;

                const isTwo = avg !== null && avg < 2.51;
                const isLowMarks = marksCount < minMarks;

                if (isTwo || isLowMarks) {
                    debtors.push({
                        studentId: sIdNum,
                        name: sName,
                        className: clsName,
                        classSortKey: parseClassSortKey(clsName),
                        subject: subject,
                        groupId: g.id,
                        marksCount,
                        minMarks,
                        weeklyLessons: weekly,
                        avg,
                        marksStr: numMarks.map(x => `${x.name}${getSup(x.weight || 1)}`).join(' ') || 'нет оценок',
                        isTwo,
                        isLowMarks
                    });
                }
            });
        });

        // Сортировка: 1) Номер класса от меньшего к большему, 2) ФИО учеников строго по алфавиту
        debtors.sort((a, b) => {
            if (a.classSortKey.grade !== b.classSortKey.grade) {
                return a.classSortKey.grade - b.classSortKey.grade;
            }
            if (a.classSortKey.sub !== b.classSortKey.sub) {
                return a.classSortKey.sub - b.classSortKey.sub;
            }
            const letCmp = a.classSortKey.letter.localeCompare(b.classSortKey.letter, 'ru');
            if (letCmp !== 0) return letCmp;
            return a.name.localeCompare(b.name, 'ru');
        });

        return {
            debtors,
            totalGroups: groups.length,
            totalStudents: totalPupilsCount
        };
    }

    /** Модальное окно «Двоечники и мало оценок» */
    function openDebtorsModal() {
        document.querySelectorAll('.mshhlpr-modal-overlay').forEach(el => el.remove());

        const ov = document.createElement('div');
        ov.className = 'mshhlpr-modal-overlay';
        ov.innerHTML = `
            <div class="mshhlpr-modal-content" style="width:min(1150px,96vw);max-width:98vw;height:88vh;display:flex;flex-direction:column;overflow:hidden;background:#fff;border-radius:12px;box-shadow:0 20px 40px rgba(0,0,0,0.25);">
                <div class="mshhlpr-modal-header" style="flex-shrink:0;padding:12px 20px;background:linear-gradient(135deg,#e11d48,#be123c)!important;display:flex;align-items:center;justify-content:space-between;">
                    <div style="display:flex;align-items:center;gap:10px;">
                        <span style="font-size:18px;">⚠️</span>
                        <div style="display:flex;flex-direction:column;">
                            <span style="font-size:15px;font-weight:800;color:#fff;">Двоечники и мало оценок для аттестации</span>
                            <span style="font-size:11.5px;color:rgba(255,255,255,0.85);">Аудит успеваемости в ваших учебных классах</span>
                        </div>
                    </div>
                    <button class="mshhlpr-modal-close" style="color:#fff;background:none;border:none;font-size:22px;cursor:pointer;line-height:1;">&times;</button>
                </div>
                <div id="msh-debtors-body" style="flex:1;display:flex;flex-direction:column;overflow:hidden;background:#f8fafc;position:relative;">
                    <div style="display:flex;flex-direction:column;align-items:center;justify-content:center;height:100%;gap:12px;">
                        <div class="mshhlpr-loader-icon" style="font-size:28px;">⏳</div>
                        <div id="msh-deb-txt" style="font-size:14px;font-weight:700;color:#e11d48;">Подготовка к анализу ваших классов...</div>
                        <div style="width:260px;height:8px;background:#e2e8f0;border-radius:9999px;overflow:hidden;">
                            <div id="msh-deb-bar" style="width:10%;height:100%;background:#e11d48;transition:width 0.2s;"></div>
                        </div>
                    </div>
                </div>
            </div>
        `;
        document.body.appendChild(ov);

        const close = () => { abortCtrl?.abort(); ov.remove(); };
        ov.querySelector('.mshhlpr-modal-close').onclick = close;
        ov.onclick = e => e.target === ov && close();

        const bodySlot = ov.querySelector('#msh-debtors-body');
        const progTxt = ov.querySelector('#msh-deb-txt');
        const progBar = ov.querySelector('#msh-deb-bar');

        let abortCtrl = new AbortController();
        const onProgress = (pct, text) => {
            if (progBar) progBar.style.width = `${pct}%`;
            if (progTxt) progTxt.textContent = text;
        };

        const loadData = async () => {
            try {
                const res = await auditMyDebtors(onProgress, abortCtrl.signal);
                if (!res || abortCtrl.signal.aborted) return;
                renderDebtorsView(bodySlot, res, loadData);
            } catch (err) {
                if (err.name === 'AbortError') return;
                bodySlot.innerHTML = `<div style="padding:40px;text-align:center;color:#dc2626;font-weight:700;">❌ Ошибка: ${err.message}</div>`;
            }
        };

        loadData();
    }

    /** Рендер интерфейса результатов аудита */
    function renderDebtorsView(container, data, onReload) {
        const { debtors, totalGroups, totalStudents } = data;

        const twoCount = debtors.filter(d => d.isTwo).length;
        const lowMarksCount = debtors.filter(d => d.isLowMarks).length;
        const bothCount = debtors.filter(d => d.isTwo && d.isLowMarks).length;

        const availableClasses = [...new Set(debtors.map(d => d.className))].sort((a, b) => {
            const ka = parseClassSortKey(a);
            const kb = parseClassSortKey(b);
            if (ka.grade !== kb.grade) return ka.grade - kb.grade;
            if (ka.sub !== kb.sub) return ka.sub - kb.sub;
            return ka.letter.localeCompare(kb.letter, 'ru');
        });

        let currentFilter = 'all'; // all, two, low, both
        let selectedClass = 'all';

        const styleId = 'msh-debtors-helper-css';
        if (!document.getElementById(styleId)) {
            const st = document.createElement('style');
            st.id = styleId;
            st.textContent = `
                .msh-deb-table { width: 100%; border-collapse: separate; border-spacing: 0; font-size: 12.5px; }
                .msh-deb-table thead th { background: #f8fafc; color: #475569; font-weight: 700; padding: 8px 8px; border-bottom: 2px solid #e2e8f0; text-align: left; position: sticky; top: 0; z-index: 10; white-space: nowrap; box-shadow: inset 0 -2px 0 #cbd5e1; }
                .msh-deb-table td { padding: 6px 8px; border-bottom: 1px solid #f1f5f9; color: #1e293b; white-space: nowrap; vertical-align: middle; }
                .msh-deb-table tbody tr:hover td { background: #f8fafc; }
                .col-deb-idx { width: 34px !important; text-align: center !important; padding-left: 4px !important; padding-right: 4px !important; }
                .col-deb-cls { width: 62px !important; text-align: center !important; padding-left: 2px !important; padding-right: 6px !important; }
                .col-deb-name { padding-left: 4px !important; }
            `;
            document.head.appendChild(st);
        }

        container.innerHTML = `
            <div style="display:flex;flex-direction:column;height:100%;overflow:hidden;">
                <!-- Верхняя панель управления и фильтров -->
                <div style="background:#fff;border-bottom:1px solid #e2e8f0;padding:10px 18px;display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;flex-shrink:0;">
                    <!-- Левая часть: фильтры категорий -->
                    <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;" id="msh-deb-filters">
                        <div class="msh-ma-chip active" data-f="all">Все (${debtors.length})</div>
                        <div class="msh-ma-chip" data-f="two" style="color:#b91c1c;border-color:#fecaca;">🚨 Выходит 2 (${twoCount})</div>
                        <div class="msh-ma-chip" data-f="low" style="color:#c2410c;border-color:#fed7aa;">⚠️ Мало оценок (${lowMarksCount})</div>
                        ${bothCount > 0 ? `<div class="msh-ma-chip" data-f="both" style="color:#991b1b;border-color:#f87171;">🚨+⚠️ Оба условия (${bothCount})</div>` : ''}
                    </div>

                    <!-- Правая часть: селектор класса, кнопки копирования и обновления -->
                    <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                        <span style="font-size:12px;color:#64748b;font-weight:700;">Класс:</span>
                        <select id="msh-deb-class-sel" class="mshhlpr-select" style="height:32px;font-size:12px;font-weight:700;">
                            <option value="all">Все классы</option>
                            ${availableClasses.map(c => `<option value="${c}">${c}</option>`).join('')}
                        </select>

                        <button id="msh-deb-copy-btn" class="mshhlpr-universal-toggle-btn mshhlpr-compact-toggle" style="background:#4f46e5!important;color:#fff!important;height:32px;padding:0 12px;cursor:pointer;border:none!important;border-radius:6px!important;" title="Скопировать простой список (Класс и ФИО)">
                            <span class="mshhlpr-universal-toggle-text" style="color:#fff!important;font-weight:700;font-size:12px;">📋 Скопировать список</span>
                        </button>

                        <button id="msh-deb-reload-btn" class="msh-ma-icon-btn" title="Обновить данные с сервера" style="width:32px;height:32px;display:inline-flex;align-items:center;justify-content:center;border:1px solid #cbd5e1;border-radius:6px;background:#fff;cursor:pointer;font-size:15px;">🔄</button>
                    </div>
                </div>

                <!-- Основная область: таблица списка -->
                <div style="flex:1;overflow:auto;position:relative;" id="msh-deb-table-wrap">
                    <table class="msh-deb-table" id="msh-deb-tbl">
                        <thead>
                            <tr>
                                <th class="col-deb-idx">№</th>
                                <th class="col-deb-cls">Класс</th>
                                <th class="col-deb-name" style="min-width:180px;">ФИО ученика</th>
                                <th style="min-width:130px;">Предмет</th>
                                <th style="width:75px;text-align:center;">Ср. балл</th>
                                <th style="width:80px;text-align:center;">Оценок</th>
                                <th style="min-width:120px;">Текущие оценки</th>
                                <th>Статус / Причина</th>
                            </tr>
                        </thead>
                        <tbody></tbody>
                    </table>
                </div>

                <!-- Подвал со сводкой -->
                <div style="background:#fff;border-top:1px solid #e2e8f0;padding:8px 18px;display:flex;align-items:center;justify-content:space-between;font-size:12px;color:#64748b;flex-shrink:0;">
                    <div>Проверено групп: <b>${totalGroups}</b> | Учеников в базе: <b>${totalStudents}</b></div>
                    <div id="msh-deb-visible-cnt">Показано: <b>${debtors.length}</b> уч.</div>
                </div>
            </div>
        `;

        const filterBox = container.querySelector('#msh-deb-filters');
        const classSel = container.querySelector('#msh-deb-class-sel');
        const copyBtn = container.querySelector('#msh-deb-copy-btn');
        const reloadBtn = container.querySelector('#msh-deb-reload-btn');
        const tbody = container.querySelector('#msh-deb-tbl tbody');
        const visCnt = container.querySelector('#msh-deb-visible-cnt');

        function getFiltered() {
            return debtors.filter(d => {
                if (selectedClass !== 'all' && d.className !== selectedClass) return false;
                if (currentFilter === 'two') return d.isTwo;
                if (currentFilter === 'low') return d.isLowMarks;
                if (currentFilter === 'both') return d.isTwo && d.isLowMarks;
                return true;
            });
        }

        function renderRows() {
            const list = getFiltered();
            visCnt.innerHTML = `Показано: <b>${list.length}</b> из ${debtors.length}`;

            if (!list.length) {
                tbody.innerHTML = `
                    <tr>
                        <td colspan="8" style="text-align:center;padding:40px;color:#15803d;background:#f0fdf4;">
                            <div style="font-size:36px;margin-bottom:8px;">🎉</div>
                            <div style="font-size:15px;font-weight:700;">Отлично! Проблемных учеников не найдено.</div>
                            <div style="font-size:12px;color:#64748b;margin-top:4px;">Все ученики аттестуются и имеют удовлетворительные баллы.</div>
                        </td>
                    </tr>
                `;
                return;
            }

            tbody.innerHTML = list.map((st, idx) => {
                const col = getMarkColor(st.avg);
                const isTwoBadge = st.isTwo ? '<span class="mshhlpr-badge" style="background:#fee2e2;color:#b91c1c;font-weight:700;margin-right:4px;">🚨 Выходит 2</span>' : '';
                const isLowBadge = st.isLowMarks ? `<span class="mshhlpr-badge" style="background:#ffedd5;color:#c2410c;font-weight:700;">⚠️ Мало оценок (${st.marksCount}/${st.minMarks})</span>` : '';

                return `
                    <tr>
                        <td class="col-deb-idx" style="color:#64748b;font-weight:600;">${idx + 1}</td>
                        <td class="col-deb-cls">
                            <span class="mshhlpr-badge" style="background:#ede9fe;color:#6d28d9;font-weight:800;font-size:12px;padding:2px 6px;">${st.className}</span>
                        </td>
                        <td class="col-deb-name" style="font-weight:700;color:#1e293b;">${st.name}</td>
                        <td style="color:#475569;font-weight:600;">${st.subject}</td>
                        <td style="text-align:center;">
                            <span class="msh-score-pill" style="background:${col.bg};color:${col.color};border:1px solid ${col.border};font-weight:800;">${col.text}</span>
                        </td>
                        <td style="text-align:center;font-weight:700;color:${st.isLowMarks ? '#c2410c' : '#15803d'};">
                            ${st.marksCount} / ${st.minMarks}
                        </td>
                        <td style="font-family:'Segoe UI',monospace;font-size:12.5px;color:#334155;">
                            ${st.marksStr}
                        </td>
                        <td>
                            ${isTwoBadge} ${isLowBadge}
                        </td>
                    </tr>
                `;
            }).join('');
        }

        filterBox.onclick = e => {
            const chip = e.target.closest('.msh-ma-chip');
            if (!chip) return;
            filterBox.querySelectorAll('.msh-ma-chip').forEach(c => c.classList.remove('active'));
            chip.classList.add('active');
            currentFilter = chip.dataset.f;
            renderRows();
        };

        classSel.onchange = () => {
            selectedClass = classSel.value;
            renderRows();
        };

        reloadBtn.onclick = () => {
            onReload();
        };

        // Копирование простого текстового списка: Класс и ФИО ученика
        copyBtn.onclick = () => {
            const list = getFiltered();
            if (!list.length) return alert('Список пуст для копирования!');

            const text = list.map(st => {
                const reasons = [];
                if (st.isTwo) reasons.push(`выходит 2 (ср. ${st.avg ? st.avg.toFixed(2) : '—'})`);
                if (st.isLowMarks) reasons.push(`мало оценок (${st.marksCount} из ${st.minMarks})`);
                return `${st.className}\t${st.name}\t${st.subject} (${reasons.join(', ')})`;
            }).join('\n');

            navigator.clipboard.writeText(text).then(() => {
                const span = copyBtn.querySelector('.mshhlpr-universal-toggle-text');
                const orig = span.textContent;
                span.textContent = `✅ Скопировано (${list.length})!`;
                setTimeout(() => { span.textContent = orig; }, 1800);
            }).catch(() => {
                alert('Не удалось скопировать в буфер обмена.');
            });
        };

        renderRows();
    }

    /** Внедрение кнопки в панель управления на странице журнала */
    function injectDebtorsButton() {
        if (location.pathname.replace(/\/$/, '') !== TARGET_PATH) {
            document.getElementById(BTN_ID)?.remove();
            return;
        }

        const aside = document.querySelector('aside.rUlQ9EWlNWIMbbZh.Et14spNe2tEZiyY3')
                   || document.querySelector('aside:has(button[data-test-component="schoolButtonChoice"])');
        if (!aside) return;

        if (document.getElementById(BTN_ID)) return;

        const btn = document.createElement('button');
        btn.id = BTN_ID;
        btn.type = 'button';
        btn.className = 'mshhlpr-universal-toggle-btn mshhlpr-compact-toggle';
        btn.style.cssText = 'background:linear-gradient(135deg,#e11d48,#be123c)!important;margin-right:6px!important;flex-shrink:0!important;cursor:pointer!important;';
        btn.innerHTML = '<span class="mshhlpr-universal-toggle-text" style="color:#fff!important;">⚠️ Двоечники и мало оценок</span>';
        btn.onclick = e => {
            e.preventDefault();
            e.stopPropagation();
            openDebtorsModal();
        };

        const marksBtn = document.getElementById('mesh-marks-analytics-btn');
        if (marksBtn) {
            marksBtn.after(btn);
        } else {
            aside.prepend(btn);
        }
    }

    window.initDebtorsHelper = function () {
        console.log(LOG, 'Модуль аудита двоечников и дефицита оценок запущен.');
        let scheduled = false;
        new MutationObserver(() => {
            if (!scheduled) {
                scheduled = true;
                requestAnimationFrame(() => { injectDebtorsButton(); scheduled = false; });
            }
        }).observe(document.body, { childList: true, subtree: true });

        injectDebtorsButton();
    };

    window.openDebtorsModal = openDebtorsModal;
})();

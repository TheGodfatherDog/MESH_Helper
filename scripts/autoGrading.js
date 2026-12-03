// scripts/autoGrading.js

window.initAutoGrading = function () {
    const LOG = '[МЭШ][autoGrading]';
    const BUTTON_ID = 'mshhlpr-auto-grading-btn';
    const MODAL_ID = 'mshhlpr-auto-grading-modal';
    const REQUEST_TIMEOUT_MS = 20000;

    const getApiBase = () => (typeof getMeshApiBase === 'function' ? getMeshApiBase() : (window.getMeshApiBase?.() || location.origin));
    const coreApi = () => `${getApiBase()}/api/ej/core/teacher/v1`;
    const planApi = () => `${getApiBase()}/api/ej/plan/teacher/v1`;
    const lrsV2Api = () => `${getApiBase()}/api/lrs/v2`;

    const defaults = Object.freeze({
        thresholdUnit: 'percent',
        grade3: 50,
        grade4: 70,
        grade5: 85,
        noGrade5: false,
        penalizeAttempts: false,
        absentMode: 'skip',
        missingMode: '2',
        existingMode: 'skip'
    });

    const profileIdCache = new Map();
    let activeModalState = null;
    let lastPathname = '';
    let routeCheckScheduled = false;
    let loadSeq = 0;
    let saveTimer = null;

    const pad = value => String(value).padStart(2, '0');

    const escapeHtml = value => String(value ?? '')
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;')
        .replaceAll("'", '&#039;');

    const asArray = value => {
        if (Array.isArray(value)) return value;
        if (!value || typeof value !== 'object') return [];
        for (const key of ['data', 'items', 'content', 'student_profiles', 'homeworks']) {
            if (Array.isArray(value[key])) return value[key];
        }
        return [];
    };

    // === РАСЧЁТНАЯ ЛОГИКА ===

    function parsePortalDate(value) {
        if (value instanceof Date) return new Date(value.getTime());
        if (Array.isArray(value) && value.length >= 3) {
            return new Date(Number(value[0]), Number(value[1]) - 1, Number(value[2]));
        }
        if (typeof value !== 'string') return null;

        const raw = value.trim();
        let match = raw.match(/^(\d{2})\.(\d{2})\.(\d{4})/);
        if (match) return new Date(Number(match[3]), Number(match[2]) - 1, Number(match[1]));

        match = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
        if (match) return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));

        const parsed = new Date(raw);
        return Number.isNaN(parsed.getTime()) ? null : parsed;
    }

    function formatPortalDate(value) {
        const date = parsePortalDate(value);
        if (!date) return '';
        return `${pad(date.getDate())}.${pad(date.getMonth() + 1)}.${date.getFullYear()}`;
    }

    function formatIsoDate(value) {
        const date = parsePortalDate(value);
        if (!date) return '';
        return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
    }

    function validateThresholds(settings) {
        const values = [settings.grade3, settings.grade4, settings.grade5].map(Number);
        if (values.some(value => !Number.isFinite(value) || value < 0)) {
            return 'Пороги должны быть неотрицательными числами.';
        }
        if (!(values[0] < values[1] && values[1] < values[2])) {
            return 'Пороги для 3, 4 и 5 должны возрастать.';
        }
        if (settings.thresholdUnit === 'percent' && values[2] > 100) {
            return 'Процентный порог не может быть больше 100%.';
        }
        return '';
    }

    function getBaseGrade(score, maxScore, settings) {
        const safeScore = Number(score) || 0;
        const safeMax = Number(maxScore) || 0;
        const value = settings.thresholdUnit === 'points'
            ? safeScore
            : (safeMax > 0 ? safeScore / safeMax * 100 : 0);

        if (value >= Number(settings.grade5)) return 5;
        if (value >= Number(settings.grade4)) return 4;
        if (value >= Number(settings.grade3)) return 3;
        return 2;
    }

    function getAttemptTime(attempt) {
        const raw = attempt?.completed_at || attempt?.finished_at || attempt?.updated_at || attempt?.started_at;
        const value = raw ? new Date(raw).getTime() : 0;
        return Number.isNaN(value) ? 0 : value;
    }

    function getAttemptTestKey(attempt) {
        const context = attempt?.context || {};
        return [
            context.work_id || 'work',
            context.material_id || attempt?.activity_id || 'material'
        ].join(':');
    }

    function pickBestAttempt(attempts) {
        return [...attempts].sort((left, right) => {
            const leftScale = Number(left.recommended_mark_scale) || 0;
            const rightScale = Number(right.recommended_mark_scale) || 0;
            const leftRate = leftScale > 0 ? Number(left.recommended_mark || 0) / leftScale : 0;
            const rightRate = rightScale > 0 ? Number(right.recommended_mark || 0) / rightScale : 0;
            if (rightRate !== leftRate) return rightRate - leftRate;
            return getAttemptTime(right) - getAttemptTime(left);
        })[0] || null;
    }

    function summarizeAttempts(attempts = []) {
        const groups = new Map();
        const validAttempts = attempts.filter(attempt => Number(attempt?.recommended_mark_scale) > 0);
        validAttempts.forEach(attempt => {
            const key = getAttemptTestKey(attempt);
            if (!groups.has(key)) groups.set(key, []);
            groups.get(key).push(attempt);
        });

        let score = 0;
        let maxScore = 0;
        let extraAttempts = 0;

        groups.forEach(group => {
            const best = pickBestAttempt(group);
            if (best) {
                score += Number(best.recommended_mark) || 0;
                maxScore += Number(best.recommended_mark_scale) || 0;
            }
            extraAttempts += Math.max(0, group.length - 1);
        });

        const testsCount = groups.size;
        return {
            score,
            maxScore,
            testsCount,
            attemptsCount: validAttempts.length,
            extraAttempts,
            averageExtraAttempts: testsCount > 0 ? extraAttempts / testsCount : 0
        };
    }

    function calculateGrade(summary, settings) {
        const baseGrade = getBaseGrade(summary.score, summary.maxScore, settings);
        let finalGrade = baseGrade;
        let penalty = 0;

        if (settings.penalizeAttempts && baseGrade !== 2) {
            penalty = Number(summary.averageExtraAttempts) || 0;
            finalGrade = Math.max(3, Math.round(baseGrade - penalty));
        }

        if (settings.noGrade5 && finalGrade === 5) {
            finalGrade = 4;
        }

        return { baseGrade, finalGrade, penalty };
    }

    // === АВТОРИЗАЦИЯ И API (V3.0.2) ===

    function isDigitalEntry(entry) {
        return Boolean(entry && !entry.deleted_at && entry.is_digital_homework === true);
    }

    function digitalEntries(homework) {
        return (homework?.homework_entries || []).filter(isDigitalEntry);
    }

    function getHomeworkIdFromPath() {
        return location.pathname.match(/^\/teacher\/study-process\/home-tasks\/(\d+)/)?.[1] || '';
    }

    function buildQuery(params) {
        const query = new URLSearchParams();
        Object.entries(params || {}).forEach(([key, value]) => {
            if (value === undefined || value === null || value === '') return;
            query.set(key, Array.isArray(value) ? value.join(',') : String(value));
        });
        const result = query.toString();
        return result ? `?${result}` : '';
    }

    function resolveAid(aid) {
        const ok = value => {
            const n = Number(value);
            return n > 0 && n < 100 ? n : 0;
        };
        let resolved = ok(aid) || ok(new URLSearchParams(location.search).get('academic_year_id'));
        if (!resolved) {
            try {
                for (const res of performance.getEntriesByType('resource').reverse()) {
                    const m = res.name.match(/[?&]academic_year_id=(\d+)/);
                    if (m && (resolved = ok(m[1]))) break;
                }
            } catch (e) {}
        }
        return String(resolved || 14);
    }

    async function fetchTeacherProfileId(apiBase, token) {
        const cacheKey = `${apiBase}|${token}`;
        if (profileIdCache.has(cacheKey)) return profileIdCache.get(cacheKey);

        try {
            const response = await fetch(`${apiBase}/api/ej/acl/v1/sessions`, {
                method: 'POST',
                credentials: 'same-origin',
                headers: {
                    accept: 'application/json',
                    'content-type': 'application/json',
                    authorization: `Bearer ${token}`,
                    'x-mes-subsystem': 'teacherweb',
                    'x-mes-hostid': '9',
                    'x-mes-roleid': '9'
                },
                body: JSON.stringify({ auth_token: token })
            });
            if (response.ok) {
                const data = await response.json();
                const teacher = data.profiles?.find(p => p.type === 'teacher' || p.profile_type === 'teacher')
                    || data.profiles?.[0];
                const id = teacher?.id ? String(teacher.id) : '';
                if (id) {
                    profileIdCache.set(cacheKey, id);
                    return id;
                }
            }
        } catch (e) {}
        return '';
    }

    async function getAuth() {
        const auth = (typeof getMeshAuthSession === 'function') ? await getMeshAuthSession() : null;
        const token = auth?.token || '';
        if (!token) {
            throw new Error('Токен МЭШ ещё не получен. Обновите страницу портала и повторите попытку.');
        }
        const profileId = auth?.profileId || await fetchTeacherProfileId(getApiBase(), token);
        return {
            token,
            profileId: String(profileId || ''),
            aid: resolveAid(auth?.aid)
        };
    }

    async function getHeaders(subsystem = 'teacherweb') {
        const auth = await getAuth();
        const headers = {
            accept: 'application/json',
            authorization: `Bearer ${auth.token}`,
            'content-type': 'application/json',
            'profile-id': auth.profileId,
            'x-mes-hostid': '9',
            'x-mes-roleid': '9',
            'x-mes-subsystem': subsystem
        };
        if (auth.aid) headers.aid = auth.aid;
        return headers;
    }

    async function requestJson(url, options = {}) {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
        try {
            const response = await fetch(url, {
                credentials: 'same-origin',
                ...options,
                signal: controller.signal
            });
            const text = response.status === 204 ? '' : await response.text();
            let data = null;
            if (text) {
                try { data = JSON.parse(text); } catch { data = text; }
            }
            if (!response.ok) {
                const message = data?.message || data?.error || `HTTP ${response.status}`;
                const error = new Error(String(message));
                error.status = response.status;
                error.data = data;
                throw error;
            }
            return { data, headers: response.headers, status: response.status };
        } catch (error) {
            if (error?.name === 'AbortError') throw new Error('МЭШ не ответил за 20 секунд.');
            throw error;
        } finally {
            clearTimeout(timeout);
        }
    }

    async function coreGet(path, params = {}) {
        return requestJson(`${coreApi()}${path}${buildQuery(params)}`, {
            headers: await getHeaders('teacherweb')
        });
    }

    async function planGet(path, params = {}) {
        return requestJson(`${planApi()}${path}${buildQuery(params)}`, {
            headers: await getHeaders('teacherweb')
        });
    }

    async function lrsRequest(body, page = 0) {
        return requestJson(`${lrsV2Api()}/bulk/results?page=${page}&size=50`, {
            method: 'POST',
            headers: await getHeaders('teacherweb'),
            body: JSON.stringify(body)
        });
    }

    async function fetchLrsResults(entries) {
        const requestBody = {
            results: entries.map(entry => ({ work_id: String(entry.id), work_type: 1 }))
        };
        if (!requestBody.results.length) return [];

        let page = 0;
        let pages = 1;
        const results = [];
        do {
            const response = await lrsRequest(requestBody, page);
            const payload = response.data || {};
            results.push(...asArray(payload));
            pages = Number(payload.totalPages ?? payload.total_pages ?? 1) || 1;
            page += 1;
        } while (page < pages);
        return results;
    }

    async function fetchAllCore(path, params, perPage = 300) {
        let page = 1;
        let pages = 1;
        const items = [];
        do {
            const response = await coreGet(path, { ...params, page, per_page: perPage });
            items.push(...asArray(response.data));
            pages = Number(
                response.headers.get('x-pagination-total-pages') ||
                response.headers.get('X-Pagination-Total-Pages') ||
                response.data?.totalPages ||
                response.data?.total_pages ||
                1
            ) || 1;
            page += 1;
        } while (page <= pages);
        return items;
    }

    // === НАСТРОЙКИ ПРОФИЛЯ УЧИТЕЛЯ ===

    function getTeacherStorageKeys() {
        const proj = (typeof getCurrentProject === 'function') ? getCurrentProject() : null;
        return ['activeTeacher', 'profiles', ...(proj?.id ? [`activeTeacher_${proj.id}`] : [])];
    }

    function normalizeSettings(raw = {}) {
        const num = (v, fallback) => {
            const n = Number(v);
            return Number.isFinite(n) ? n : fallback;
        };
        return {
            thresholdUnit: raw.thresholdUnit === 'points' ? 'points' : 'percent',
            grade3: num(raw.grade3, defaults.grade3),
            grade4: num(raw.grade4, defaults.grade4),
            grade5: num(raw.grade5, defaults.grade5),
            noGrade5: Boolean(raw.noGrade5),
            penalizeAttempts: Boolean(raw.penalizeAttempts),
            absentMode: raw.absentMode === 'completed' ? 'completed' : 'skip',
            missingMode: raw.missingMode === 'skip' ? 'skip' : '2',
            existingMode: raw.existingMode === 'overwrite' ? 'overwrite' : 'skip'
        };
    }

    async function readSettings() {
        const stored = await chrome.storage.local.get(getTeacherStorageKeys());
        const teacherKey = (typeof getMeshActiveTeacher === 'function' ? getMeshActiveTeacher(stored) : stored.activeTeacher) || 'default';
        const saved = stored.profiles?.[teacherKey]?.autoGradingSettings || {};
        return normalizeSettings(saved);
    }

    async function saveSettings(settings) {
        const normalized = normalizeSettings(settings);
        const stored = await chrome.storage.local.get(getTeacherStorageKeys());
        const teacherKey = (typeof getMeshActiveTeacher === 'function' ? getMeshActiveTeacher(stored) : stored.activeTeacher) || 'default';
        const profiles = stored.profiles || {};
        profiles[teacherKey] = {
            ...(profiles[teacherKey] || {}),
            autoGradingSettings: normalized
        };
        await chrome.storage.local.set({ profiles });
    }

    // === ПРИНЯТИЕ РЕШЕНИЙ И СБОР ДАННЫХ ===

    function applyRowDecision(row, settings) {
        const existingMark = row.existingMark;
        let proposedGrade = row.isCompleted
            ? row.calculation.finalGrade
            : (settings.missingMode === '2' ? 2 : null);
        let action = existingMark ? 'update' : 'create';
        let reason = '';

        if (row.absent && settings.absentMode === 'skip') {
            proposedGrade = null;
            action = 'skip';
            reason = 'Отсутствовал на уроке';
        } else if (row.absent && !row.isCompleted) {
            proposedGrade = null;
            action = 'skip';
            reason = 'Не выполнено при отсутствии';
        } else if (existingMark && settings.existingMode === 'skip') {
            proposedGrade = null;
            action = 'skip';
            reason = `Уже стоит ${existingMark.name}`;
        } else if (!row.isCompleted && settings.missingMode === 'skip') {
            proposedGrade = null;
            action = 'skip';
            reason = 'ЦДЗ не выполнено';
        } else if (existingMark && Number(existingMark.name) === Number(proposedGrade)) {
            action = 'skip';
            reason = 'Уже совпадает';
        }

        row.proposedGrade = proposedGrade;
        row.action = action;
        row.reason = reason;
    }

    async function getCurrentHomework() {
        const homeworkId = getHomeworkIdFromPath();
        if (!homeworkId) throw new Error('Откройте страницу конкретного домашнего задания.');
        return (await coreGet(`/homeworks/${homeworkId}`)).data;
    }

    async function getGroup(groupId) {
        const response = await planGet(`/groups/${groupId}`);
        return response.data;
    }

    async function getScheduleItem(homework, aid) {
        const isoDate = formatIsoDate(homework.date_prepared_for);
        const response = await planGet('/schedule_items', {
            academic_year_id: aid,
            group_id: homework.group_id,
            from: isoDate,
            to: isoDate,
            with_course_calendar_info: true,
            with_group_class_subject_info: true,
            with_lesson_info: true,
            with_period: true,
            with_rooms_info: true,
            per_page: 100
        });
        return asArray(response.data).find(item =>
            item.homeworks_to_verify?.some(link => Number(link.id) === Number(homework.id))
        ) || null;
    }

    async function getProfiles(studentIds, aid) {
        if (!studentIds.length) return [];
        return fetchAllCore('/student_profiles', {
            ids: studentIds,
            academic_year_id: aid,
            with_archived_groups: true
        }, 100);
    }

    async function getControlForm(homework, group, profiles, aid) {
        let educationLevelId = group.education_level_id || profiles.find(profile => profile.education_level_id)?.education_level_id;
        if (!educationLevelId && group.class_level_id) {
            const classLevels = asArray((await coreGet('/class_levels')).data);
            educationLevelId = classLevels.find(level => Number(level.id) === Number(group.class_level_id))?.education_level_id;
        }
        const schoolId = profiles.find(profile => profile.school_id)?.school_id || group.school_id;
        if (!educationLevelId || !schoolId) return null;

        const response = await coreGet('/control_forms', {
            type: 'digital_training',
            education_level_id: educationLevelId,
            with_grade_system: true,
            with_deleted: false,
            academic_year_id: aid,
            school_id: schoolId,
            subject_id: homework.subject_id
        });
        return asArray(response.data)[0] || null;
    }

    function isAbsentOnLesson(attendances, studentId, scheduleLessonId) {
        return attendances.some(item =>
            Number(item.student_profile_id) === Number(studentId) &&
            Number(item.schedule_lesson_id) === Number(scheduleLessonId) &&
            Boolean(item.absence_reason_id || item.nonattendance_reason_id || item.id)
        );
    }

    function getProfileName(profile) {
        return profile.full_name || profile.user_name || profile.short_name || [
            profile.last_name || profile.user?.last_name,
            profile.first_name || profile.user?.first_name,
            profile.middle_name || profile.user?.middle_name
        ].filter(Boolean).join(' ') || `Ученик ${profile.id}`;
    }

    function findStudentMark(marks, studentId) {
        return marks.find(mark => Number(mark.student_profile_id) === Number(studentId)) || null;
    }

    function attemptsForStudent(lrsResults, profile, assignedEntryIds) {
        const personId = String(profile.person_id || '');
        const entryIds = new Set(assignedEntryIds.map(Number));
        return lrsResults.filter(result => {
            const context = result.context || {};
            return String(context.person_id || '') === personId && entryIds.has(Number(context.work_id));
        });
    }

    async function fetchHomeworkData() {
        const auth = await getAuth();
        const homework = await getCurrentHomework();
        const entries = homework.deleted_at ? [] : digitalEntries(homework);
        if (!entries.length) {
            return { homework, entries: [], group: null, profiles: [], lrsResults: [], scheduleItem: null, controlForm: null, marks: [], attendances: [], warning: 'В этом задании нет автопроверяемых тестов ЦДЗ.' };
        }

        const studentIds = [...new Set(entries.flatMap(entry => entry.student_ids || []).map(Number).filter(Boolean))];
        const [group, profiles, lrsResults, scheduleItem] = await Promise.all([
            getGroup(homework.group_id),
            getProfiles(studentIds, auth.aid),
            fetchLrsResults(entries),
            getScheduleItem(homework, auth.aid)
        ]);

        if (!scheduleItem) {
            return { homework, entries, group, profiles, lrsResults, scheduleItem: null, controlForm: null, marks: [], attendances: [], warning: 'Не найден целевой урок для домашнего задания.' };
        }

        const controlForm = await getControlForm(homework, group, profiles, auth.aid);
        if (!controlForm) {
            return { homework, entries, group, profiles, lrsResults, scheduleItem, controlForm: null, marks: [], attendances: [], warning: 'Не найдена форма контроля «Цифровое задание».' };
        }

        const date = formatPortalDate(homework.date_prepared_for);
        const [marks, attendances] = await Promise.all([
            fetchAllCore('/marks', {
                control_form_id: controlForm.id,
                schedule_lesson_id: scheduleItem.id,
                with_non_numeric_entries: true
            }, 300),
            fetchAllCore('/attendances', {
                academic_year_id: auth.aid,
                subject_id: homework.subject_id,
                student_profile_ids: studentIds,
                start_at: date,
                stop_at: date
            }, 300)
        ]);

        return {
            homework,
            entries,
            group,
            profiles,
            lrsResults,
            scheduleItem,
            controlForm,
            marks,
            attendances,
            warning: ''
        };
    }

    function buildRowsFromRaw(rawData, settings) {
        if (!rawData || rawData.warning || !rawData.profiles?.length) return [];

        const rows = rawData.profiles.map(profile => {
            const assignedEntryIds = rawData.entries
                .filter(entry => entry.student_ids?.map(Number).includes(Number(profile.id)))
                .map(entry => Number(entry.id));
            const attempts = attemptsForStudent(rawData.lrsResults, profile, assignedEntryIds);
            const summary = summarizeAttempts(attempts);
            const calculation = calculateGrade(summary, settings);
            const existingMark = findStudentMark(rawData.marks, profile.id);
            const absent = isAbsentOnLesson(rawData.attendances, profile.id, rawData.scheduleItem.id);
            const isCompleted = summary.testsCount > 0 && summary.maxScore > 0;
            const row = {
                key: `${rawData.homework.id}:${profile.id}`,
                homework: rawData.homework,
                profile,
                group: rawData.group,
                scheduleItem: rawData.scheduleItem,
                controlForm: rawData.controlForm,
                existingMark,
                absent,
                isCompleted,
                summary,
                calculation
            };
            applyRowDecision(row, settings);
            return row;
        });

        rows.sort((a, b) => getProfileName(a.profile).localeCompare(getProfileName(b.profile), 'ru'));
        return rows;
    }

    // === ФОРМА НАСТРОЕК И ОТОБРАЖЕНИЕ ===

    function getSegValue(modal, field) {
        return modal.querySelector(`.mshhlpr-ag-seg[data-ag-seg="${field}"] .mshhlpr-ag-seg-btn.is-active`)?.dataset.val || '';
    }

    function setSegValue(modal, field, value) {
        const group = modal.querySelector(`.mshhlpr-ag-seg[data-ag-seg="${field}"]`);
        if (!group) return;
        group.querySelectorAll('.mshhlpr-ag-seg-btn').forEach(btn => {
            const isActive = btn.dataset.val === String(value);
            btn.classList.toggle('is-active', isActive);
            btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
        });
    }

    function readForm(modal) {
        const numVal = id => {
            const raw = modal.querySelector(`#${id}`)?.value;
            return raw === '' ? NaN : Number(raw);
        };
        const checked = id => Boolean(modal.querySelector(`#${id}`)?.checked);
        return {
            thresholdUnit: getSegValue(modal, 'thresholdUnit') === 'points' ? 'points' : 'percent',
            grade3: numVal('msh-ag-grade3'),
            grade4: numVal('msh-ag-grade4'),
            grade5: numVal('msh-ag-grade5'),
            noGrade5: checked('msh-ag-no-grade5'),
            penalizeAttempts: checked('msh-ag-penalty'),
            absentMode: getSegValue(modal, 'absentMode') === 'completed' ? 'completed' : 'skip',
            missingMode: getSegValue(modal, 'missingMode') === 'skip' ? 'skip' : '2',
            existingMode: getSegValue(modal, 'existingMode') === 'overwrite' ? 'overwrite' : 'skip'
        };
    }

    function applySettingsToForm(modal, settings) {
        setSegValue(modal, 'thresholdUnit', settings.thresholdUnit);
        setSegValue(modal, 'missingMode', settings.missingMode);
        setSegValue(modal, 'absentMode', settings.absentMode);
        setSegValue(modal, 'existingMode', settings.existingMode);
        modal.querySelector('#msh-ag-grade3').value = String(settings.grade3);
        modal.querySelector('#msh-ag-grade4').value = String(settings.grade4);
        modal.querySelector('#msh-ag-grade5').value = String(settings.grade5);
        modal.querySelector('#msh-ag-no-grade5').checked = Boolean(settings.noGrade5);
        modal.querySelector('#msh-ag-penalty').checked = Boolean(settings.penalizeAttempts);
        updateThresholdLabels(modal, settings.thresholdUnit);
    }

    function updateThresholdLabels(modal, unit) {
        const suffix = unit === 'points' ? 'б.' : '%';
        modal.querySelectorAll('[data-threshold-suffix]').forEach(el => { el.textContent = suffix; });
    }

    function getStatusBadge(row) {
        if (row.absent) return '<span class="mshhlpr-ag-badge mshhlpr-ag-badge-muted">Отсутствовал</span>';
        if (!row.isCompleted) return '<span class="mshhlpr-ag-badge mshhlpr-ag-badge-danger">Не выполнено</span>';
        return '<span class="mshhlpr-ag-badge mshhlpr-ag-badge-success">Выполнено</span>';
    }

    function markPill(grade) {
        const g = Number(grade);
        const cls = [2, 3, 4, 5].includes(g) ? `is-${g}` : 'is-muted';
        return `<span class="mshhlpr-ag-mark ${cls}">${escapeHtml(grade)}</span>`;
    }

    function renderGradeCell(row) {
        if (row.action === 'create') {
            return markPill(row.proposedGrade);
        }
        if (row.action === 'update') {
            return `<span class="mshhlpr-ag-mark-diff"><span class="mshhlpr-ag-mark is-muted">${escapeHtml(row.existingMark.name)}</span><span class="mshhlpr-ag-arrow">→</span>${markPill(row.proposedGrade)}</span>`;
        }
        if (row.existingMark) {
            return `<span class="mshhlpr-ag-mark is-muted">${escapeHtml(row.existingMark.name)}</span>`;
        }
        return '<span class="mshhlpr-ag-mark-empty">—</span>';
    }

    function renderResultCell(row) {
        if (!row.isCompleted) return '<span class="mshhlpr-ag-mark-empty">—</span>';
        const pct = row.summary.maxScore > 0 ? Math.round(row.summary.score / row.summary.maxScore * 100) : 0;
        const retryTag = row.summary.extraAttempts > 0
            ? `<span class="mshhlpr-ag-retry-tag" title="Всего попыток: ${row.summary.attemptsCount}">+${row.summary.extraAttempts} поп.</span>`
            : '';
        return `<span class="mshhlpr-ag-res-pct">${pct}%</span> <span class="mshhlpr-ag-res-pts">${row.summary.score}/${row.summary.maxScore}</span>${retryTag}`;
    }

    function updateModalHeaderMeta(modal, rawData) {
        const badge = modal.querySelector('#msh-ag-header-badge');
        if (!badge) return;
        const groupName = rawData?.group?.name || rawData?.group?.short_name || '';
        const date = rawData?.homework?.date_prepared_for ? formatPortalDate(rawData.homework.date_prepared_for) : '';
        const label = [groupName, date ? `урок ${date}` : ''].filter(Boolean).join(' · ');
        badge.textContent = label;
        badge.hidden = !label;
    }

    function renderFooterActions(modal, state) {
        const normalBox = modal.querySelector('#msh-ag-footer-normal');
        const confirmBox = modal.querySelector('#msh-ag-footer-confirm');
        const applyBtn = modal.querySelector('#msh-ag-apply');
        const confirmText = modal.querySelector('#msh-ag-confirm-text');
        const confirmOk = modal.querySelector('#msh-ag-confirm-ok');
        const confirmCancel = modal.querySelector('#msh-ag-confirm-cancel');
        const cancelBtn = modal.querySelector('#msh-ag-cancel');

        const actionable = (state?.rows || []).filter(r => r.action === 'create' || r.action === 'update');
        const count = actionable.length;
        const blocked = Boolean(state?.isLoading || state?.isApplying || state?.thresholdError || count === 0);

        if (state?.confirming && !blocked) {
            const creates = actionable.filter(r => r.action === 'create').length;
            const updates = actionable.filter(r => r.action === 'update').length;
            const details = [
                creates ? `новых: ${creates}` : '',
                updates ? `изменить: ${updates}` : ''
            ].filter(Boolean).join(', ');
            confirmText.textContent = `Выставить ${count} отметок (${details})?`;
            normalBox.hidden = true;
            confirmBox.hidden = false;
            confirmOk.disabled = false;
            confirmCancel.disabled = false;
        } else {
            normalBox.hidden = false;
            confirmBox.hidden = true;
            applyBtn.textContent = count > 0 ? `Выставить отметки (${count})` : 'Выставить отметки';
            applyBtn.disabled = blocked;
            cancelBtn.disabled = Boolean(state?.isApplying);
        }
    }

    function setControlsLocked(modal, locked) {
        const settingsEl = modal.querySelector('.mshhlpr-ag-settings');
        const refreshBtn = modal.querySelector('#msh-ag-refresh');
        if (settingsEl) settingsEl.classList.toggle('is-locked', locked);
        if (refreshBtn) refreshBtn.disabled = locked;
    }

    function setStatus(modal, text, kind = '') {
        const status = modal.querySelector('#msh-ag-status');
        if (!status) return;
        status.textContent = text || '';
        status.className = `mshhlpr-ag-status${kind ? ` is-${kind}` : ''}`;
        status.hidden = !text;
    }

    function renderPreview(modal, state) {
        const body = modal.querySelector('#msh-ag-preview-body');
        const summaryEl = modal.querySelector('#msh-ag-summary');
        const distEl = modal.querySelector('#msh-ag-dist');
        const rows = state.rows || [];
        const actionable = rows.filter(row => row.action === 'create' || row.action === 'update');
        const skipped = rows.length - actionable.length;

        summaryEl.innerHTML = rows.length
            ? `<span>Учеников: <b>${rows.length}</b></span><span class="mshhlpr-ag-dot">·</span><span>К выставлению: <b>${actionable.length}</b></span><span class="mshhlpr-ag-dot">·</span><span>Пропуск: <b>${skipped}</b></span>`
            : '<span>Нет данных для расчёта</span>';

        const counts = [5, 4, 3, 2]
            .map(g => ({ g, c: actionable.filter(r => Number(r.proposedGrade) === g).length }))
            .filter(item => item.c > 0);

        distEl.innerHTML = counts
            .map(item => `<span class="mshhlpr-ag-dist-pill is-${item.g}">${item.g}: <b>${item.c}</b></span>`)
            .join('');

        updateModalHeaderMeta(modal, state.rawData);
        renderFooterActions(modal, state);

        if (!rows.length) {
            body.innerHTML = `<tr><td colspan="6" class="mshhlpr-ag-empty">${escapeHtml(state.warning || 'Нет подходящих ЦДЗ.')}</td></tr>`;
            return;
        }

        body.innerHTML = rows.map((row, index) => {
            const actionText = row.action === 'update' ? 'Перевыставить' : row.action === 'create' ? 'Выставить' : row.reason;
            return `
                <tr>
                    <td class="mshhlpr-ag-col-num">${index + 1}</td>
                    <td class="mshhlpr-ag-col-name">${escapeHtml(getProfileName(row.profile))}</td>
                    <td>${getStatusBadge(row)}</td>
                    <td class="mshhlpr-ag-col-res">${renderResultCell(row)}</td>
                    <td class="mshhlpr-ag-col-mark">${renderGradeCell(row)}</td>
                    <td class="mshhlpr-ag-action-${row.action}">${escapeHtml(actionText)}</td>
                </tr>`;
        }).join('');
    }

    async function loadHomeworkData(modal) {
        const seq = ++loadSeq;
        const settings = readForm(modal);
        const validationError = validateThresholds(settings);

        activeModalState = {
            rawData: activeModalState?.rawData || null,
            rows: [],
            settings,
            thresholdError: validationError,
            confirming: false,
            isLoading: true,
            isApplying: false,
            warning: ''
        };

        setControlsLocked(modal, true);
        setStatus(modal, 'Загрузка результатов ЦДЗ и журнала…', 'loading');
        renderFooterActions(modal, activeModalState);

        try {
            const rawData = await fetchHomeworkData();
            if (seq !== loadSeq || !modal.isConnected) return;

            const currentSettings = readForm(modal);
            const currentErr = validateThresholds(currentSettings);
            const effectiveSettings = currentErr ? await readSettings() : currentSettings;
            const rows = buildRowsFromRaw(rawData, effectiveSettings);

            activeModalState = {
                rawData,
                rows,
                settings: effectiveSettings,
                thresholdError: currentErr,
                confirming: false,
                isLoading: false,
                isApplying: false,
                warning: rawData.warning || ''
            };

            setControlsLocked(modal, false);
            setStatus(modal, rawData.warning || '', rawData.warning ? 'warning' : '');
            renderPreview(modal, activeModalState);
        } catch (error) {
            if (seq !== loadSeq || !modal.isConnected) return;
            activeModalState.isLoading = false;
            activeModalState.rows = [];
            activeModalState.warning = error?.message || String(error);
            setControlsLocked(modal, false);
            setStatus(modal, activeModalState.warning, 'error');
            renderPreview(modal, activeModalState);
        }
    }

    function scheduleSettingsSave(settings, immediate = false) {
        clearTimeout(saveTimer);
        if (immediate) {
            saveSettings(settings).catch(err => console.warn(`${LOG} Ошибка сохранения настроек:`, err));
            return;
        }
        saveTimer = setTimeout(() => {
            saveSettings(settings).catch(err => console.warn(`${LOG} Ошибка сохранения настроек:`, err));
        }, 250);
    }

    function handleSettingsChange(modal, isNumericInput = false) {
        if (!activeModalState || activeModalState.isApplying) return;

        const settings = readForm(modal);
        const errEl = modal.querySelector('#msh-ag-threshold-err');
        const err = validateThresholds(settings);

        activeModalState.confirming = false;
        activeModalState.thresholdError = err;
        updateThresholdLabels(modal, settings.thresholdUnit);

        if (err) {
            errEl.textContent = err;
            errEl.hidden = false;
            renderFooterActions(modal, activeModalState);
            return;
        }

        errEl.textContent = '';
        errEl.hidden = true;
        activeModalState.settings = settings;
        scheduleSettingsSave(settings, !isNumericInput);

        if (activeModalState.rawData && !activeModalState.isLoading) {
            activeModalState.rows = buildRowsFromRaw(activeModalState.rawData, settings);
            renderPreview(modal, activeModalState);
        } else {
            renderFooterActions(modal, activeModalState);
        }
    }

    // === ВЫСТАВЛЕНИЕ ОТМЕТОК ===

    function createMarkPayload(row) {
        const base = row.existingMark ? { ...row.existingMark } : {};
        delete base.created_at;
        delete base.updated_at;
        return {
            ...base,
            id: row.existingMark?.id,
            name: String(row.proposedGrade),
            comment: row.existingMark?.comment || '',
            control_form_id: row.controlForm.id,
            student_profile_id: row.profile.id,
            schedule_lesson_id: row.scheduleItem.id,
            mark_type_id: 1,
            is_point: false,
            point_date: null,
            grade_origins: [{
                grade_origin: String(row.proposedGrade),
                grade_system_id: row.controlForm.grade_system_id
            }]
        };
    }

    async function writeMark(row) {
        const payload = createMarkPayload(row);
        const headers = await getHeaders('teacherweb');
        const api = coreApi();
        if (row.action === 'update') {
            return requestJson(`${api}/marks/${row.existingMark.id}`, {
                method: 'PUT',
                headers,
                body: JSON.stringify(payload)
            });
        }
        return requestJson(`${api}/marks`, {
            method: 'POST',
            headers,
            body: JSON.stringify(payload)
        });
    }

    function syncRawMark(rawData, row, responseData) {
        if (!rawData || !Array.isArray(rawData.marks)) return row.existingMark;
        const nextMark = (responseData && typeof responseData === 'object' && responseData.id)
            ? responseData
            : {
                ...(row.existingMark || {}),
                student_profile_id: row.profile.id,
                control_form_id: row.controlForm.id,
                schedule_lesson_id: row.scheduleItem.id,
                name: String(row.proposedGrade)
            };
        const idx = rawData.marks.findIndex(m => Number(m.student_profile_id) === Number(row.profile.id));
        if (idx >= 0) rawData.marks[idx] = nextMark;
        else rawData.marks.push(nextMark);
        return nextMark;
    }

    async function applyPreview(modal) {
        if (!activeModalState || activeModalState.isApplying || activeModalState.thresholdError) return;
        const rows = (activeModalState.rows || []).filter(row => row.action === 'create' || row.action === 'update');
        if (!rows.length) return;

        activeModalState.isApplying = true;
        activeModalState.confirming = false;
        setControlsLocked(modal, true);
        modal.querySelector('#msh-ag-confirm-ok').disabled = true;
        modal.querySelector('#msh-ag-confirm-cancel').disabled = true;
        renderFooterActions(modal, activeModalState);

        const successes = [];
        const failures = [];
        const footerNote = modal.querySelector('#msh-ag-footer-note');

        for (let index = 0; index < rows.length; index += 1) {
            const row = rows[index];
            const progressText = `Выставление ${index + 1} из ${rows.length}: ${getProfileName(row.profile)}…`;
            setStatus(modal, progressText, 'loading');
            if (footerNote) footerNote.textContent = progressText;

            try {
                const resp = await writeMark(row);
                const updatedMark = syncRawMark(activeModalState.rawData, row, resp?.data);
                successes.push(row);
                row.action = 'skip';
                row.reason = `Выставлено ${row.proposedGrade}`;
                row.existingMark = updatedMark;
                row.proposedGrade = null;
            } catch (error) {
                failures.push({ row, error });
                row.action = 'skip';
                row.reason = `Ошибка: ${error?.message || error}`;
            }
        }

        activeModalState.isApplying = false;
        setControlsLocked(modal, false);
        renderPreview(modal, activeModalState);

        const resultMsg = failures.length
            ? `Готово: выставлено ${successes.length}, ошибок: ${failures.length}.`
            : `Готово: выставлено ${successes.length} отметок.`;
        setStatus(modal, resultMsg, failures.length ? 'warning' : 'success');
        if (footerNote) footerNote.textContent = resultMsg;
    }

    // === МОДАЛЬНОЕ ОКНО И ВСТРАИВАНИЕ ===

    function showModal() {
        document.getElementById(MODAL_ID)?.remove();
        activeModalState = null;

        const overlay = document.createElement('div');
        overlay.id = MODAL_ID;
        overlay.className = 'mshhlpr-modal-overlay mshhlpr-ag-overlay';
        overlay.innerHTML = `
            <div class="mshhlpr-modal-content mshhlpr-ag-modal">
                <div class="mshhlpr-modal-header">
                    <div class="mshhlpr-ag-header-left">
                        <span id="msh-ag-title">Автооценка ЦДЗ</span>
                        <span id="msh-ag-header-badge" class="mshhlpr-ag-header-badge" hidden></span>
                    </div>
                    <div class="mshhlpr-ag-header-actions">
                        <button id="msh-ag-refresh" class="mshhlpr-ag-icon-btn" type="button" title="Обновить данные с сервера" aria-label="Обновить данные">🔄</button>
                        <button class="mshhlpr-modal-close" type="button" aria-label="Закрыть">&times;</button>
                    </div>
                </div>
                <div class="mshhlpr-ag-layout">
                    <div class="mshhlpr-ag-settings">
                        <div class="mshhlpr-ag-card">
                            <div class="mshhlpr-ag-card-head">
                                <span class="mshhlpr-ag-card-title">Пороги отметок</span>
                                <div class="mshhlpr-ag-seg mshhlpr-ag-seg-compact" data-ag-seg="thresholdUnit">
                                    <button type="button" class="mshhlpr-ag-seg-btn is-active" data-val="percent" aria-pressed="true">%</button>
                                    <button type="button" class="mshhlpr-ag-seg-btn" data-val="points" aria-pressed="false">Баллы</button>
                                </div>
                            </div>
                            <div class="mshhlpr-ag-thresholds">
                                ${[3, 4, 5].map(grade => `
                                    <label class="mshhlpr-ag-thr-item">
                                        <span class="mshhlpr-ag-thr-label">
                                            <span class="mshhlpr-ag-thr-badge mshhlpr-ag-thr-badge-${grade}">${grade}</span>
                                            <span>от</span>
                                        </span>
                                        <span class="mshhlpr-ag-input-with-suffix">
                                            <input id="msh-ag-grade${grade}" class="mshhlpr-input" type="number" min="0" step="1">
                                            <small data-threshold-suffix>%</small>
                                        </span>
                                    </label>`).join('')}
                            </div>
                            <div id="msh-ag-threshold-err" class="mshhlpr-ag-field-err" hidden></div>
                        </div>

                        <div class="mshhlpr-ag-card">
                            <div class="mshhlpr-ag-card-title">Ограничения</div>
                            <label class="mshhlpr-ag-switch-row">
                                <span class="mshhlpr-ag-switch-text">
                                    <strong>Не ставить 5 за ЦДЗ</strong>
                                    <small>Оценка 5 понижается до 4</small>
                                </span>
                                <span class="mshhlpr-ios-switch mshhlpr-ag-switch">
                                    <input type="checkbox" id="msh-ag-no-grade5">
                                    <span class="mshhlpr-ios-slider"></span>
                                </span>
                            </label>
                            <label class="mshhlpr-ag-switch-row">
                                <span class="mshhlpr-ag-switch-text">
                                    <strong>Штраф за доп. попытки</strong>
                                    <small>Снижает за пересдачи, не ниже 3</small>
                                </span>
                                <span class="mshhlpr-ios-switch mshhlpr-ag-switch">
                                    <input type="checkbox" id="msh-ag-penalty">
                                    <span class="mshhlpr-ios-slider"></span>
                                </span>
                            </label>
                        </div>

                        <div class="mshhlpr-ag-card">
                            <div class="mshhlpr-ag-card-title">Правила выставления</div>
                            <div class="mshhlpr-ag-seg-group">
                                <span class="mshhlpr-ag-seg-label">Невыполненное ЦДЗ</span>
                                <div class="mshhlpr-ag-seg" data-ag-seg="missingMode">
                                    <button type="button" class="mshhlpr-ag-seg-btn is-active" data-val="2" aria-pressed="true">Ставить 2</button>
                                    <button type="button" class="mshhlpr-ag-seg-btn" data-val="skip" aria-pressed="false">Не ставить</button>
                                </div>
                            </div>
                            <div class="mshhlpr-ag-seg-group">
                                <span class="mshhlpr-ag-seg-label">Отсутствующие на уроке</span>
                                <div class="mshhlpr-ag-seg" data-ag-seg="absentMode">
                                    <button type="button" class="mshhlpr-ag-seg-btn is-active" data-val="skip" aria-pressed="true">Пропускать</button>
                                    <button type="button" class="mshhlpr-ag-seg-btn" data-val="completed" aria-pressed="false">За сделанное</button>
                                </div>
                            </div>
                            <div class="mshhlpr-ag-seg-group">
                                <span class="mshhlpr-ag-seg-label">Уже есть отметка</span>
                                <div class="mshhlpr-ag-seg" data-ag-seg="existingMode">
                                    <button type="button" class="mshhlpr-ag-seg-btn is-active" data-val="skip" aria-pressed="true">Не менять</button>
                                    <button type="button" class="mshhlpr-ag-seg-btn" data-val="overwrite" aria-pressed="false">Заменить</button>
                                </div>
                            </div>
                        </div>
                    </div>

                    <div class="mshhlpr-ag-preview">
                        <div class="mshhlpr-ag-topbar">
                            <div id="msh-ag-summary" class="mshhlpr-ag-summary">
                                <span>Загрузка…</span>
                            </div>
                            <div id="msh-ag-dist" class="mshhlpr-ag-dist"></div>
                        </div>
                        <div id="msh-ag-status" class="mshhlpr-ag-status" hidden></div>
                        <div class="mshhlpr-ag-table-wrap">
                            <table class="mshhlpr-ag-table">
                                <thead><tr>
                                    <th class="mshhlpr-ag-col-num">№</th>
                                    <th>Ученик</th>
                                    <th>Статус</th>
                                    <th>Результат</th>
                                    <th>Оценка</th>
                                    <th>Итог</th>
                                </tr></thead>
                                <tbody id="msh-ag-preview-body">
                                    <tr><td colspan="6" class="mshhlpr-ag-empty">Загрузка результатов ЦДЗ…</td></tr>
                                </tbody>
                            </table>
                        </div>
                    </div>
                </div>
                <div class="mshhlpr-modal-footer mshhlpr-ag-footer">
                    <span id="msh-ag-footer-note">Настройки сохраняются для вашего профиля</span>
                    <div id="msh-ag-footer-normal" class="mshhlpr-ag-footer-actions">
                        <button id="msh-ag-cancel" class="mshhlpr-action-btn-secondary" type="button">Закрыть</button>
                        <button id="msh-ag-apply" class="mshhlpr-btn mshhlpr-btn-success" type="button" disabled>Выставить отметки</button>
                    </div>
                    <div id="msh-ag-footer-confirm" class="mshhlpr-ag-confirm-bar" hidden>
                        <span id="msh-ag-confirm-text" class="mshhlpr-ag-confirm-text"></span>
                        <button id="msh-ag-confirm-cancel" class="mshhlpr-action-btn-secondary" type="button">Отмена</button>
                        <button id="msh-ag-confirm-ok" class="mshhlpr-btn mshhlpr-btn-success" type="button">Да, выставить</button>
                    </div>
                </div>
            </div>`;
        document.body.appendChild(overlay);

        const close = () => {
            if (activeModalState?.isApplying) return;
            clearTimeout(saveTimer);
            loadSeq += 1;
            overlay.remove();
        };

        overlay.querySelector('.mshhlpr-modal-close').onclick = close;
        overlay.querySelector('#msh-ag-cancel').onclick = close;
        overlay.addEventListener('click', event => { if (event.target === overlay) close(); });

        overlay.querySelector('#msh-ag-refresh').onclick = () => {
            if (activeModalState?.isLoading || activeModalState?.isApplying) return;
            loadHomeworkData(overlay);
        };

        overlay.querySelector('#msh-ag-apply').onclick = () => {
            if (!activeModalState || activeModalState.isLoading || activeModalState.isApplying || activeModalState.thresholdError) return;
            activeModalState.confirming = true;
            renderFooterActions(overlay, activeModalState);
        };

        overlay.querySelector('#msh-ag-confirm-cancel').onclick = () => {
            if (!activeModalState || activeModalState.isApplying) return;
            activeModalState.confirming = false;
            renderFooterActions(overlay, activeModalState);
        };

        overlay.querySelector('#msh-ag-confirm-ok').onclick = () => applyPreview(overlay);

        overlay.querySelectorAll('.mshhlpr-ag-seg').forEach(group => {
            group.addEventListener('click', event => {
                const btn = event.target.closest('.mshhlpr-ag-seg-btn');
                if (!btn || !group.contains(btn)) return;
                if (activeModalState?.isApplying) return;
                setSegValue(overlay, group.dataset.agSeg, btn.dataset.val);
                handleSettingsChange(overlay, false);
            });
        });

        ['msh-ag-no-grade5', 'msh-ag-penalty'].forEach(id => {
            overlay.querySelector(`#${id}`).addEventListener('change', () => handleSettingsChange(overlay, false));
        });

        ['msh-ag-grade3', 'msh-ag-grade4', 'msh-ag-grade5'].forEach(id => {
            overlay.querySelector(`#${id}`).addEventListener('input', () => handleSettingsChange(overlay, true));
        });

        readSettings()
            .then(settings => {
                if (!overlay.isConnected) return;
                applySettingsToForm(overlay, settings);
                loadHomeworkData(overlay);
            })
            .catch(error => {
                console.warn(`${LOG} Не удалось прочитать настройки:`, error);
                if (overlay.isConnected) {
                    applySettingsToForm(overlay, defaults);
                    loadHomeworkData(overlay);
                }
            });
    }

    function injectButton() {
        const homeworkId = getHomeworkIdFromPath();
        if (!homeworkId) {
            const existing = document.getElementById(BUTTON_ID);
            if (existing) existing.remove();
            return;
        }
        if (document.getElementById(BUTTON_ID)) return;

        const actionButton = [...document.querySelectorAll('button')]
            .find(button => button.textContent.trim().includes('Действия с заданием'));
        if (!actionButton) return;

        const button = document.createElement('button');
        button.id = BUTTON_ID;
        button.type = 'button';
        button.className = 'mshhlpr-btn mshhlpr-btn-primary mshhlpr-ag-launch';
        button.innerHTML = '<span aria-hidden="true">✓</span> Автооценка ЦДЗ';
        button.onclick = event => {
            event.preventDefault();
            event.stopPropagation();
            showModal();
        };
        actionButton.insertAdjacentElement('afterend', button);
    }

    function handleRouteChange() {
        if (location.pathname !== lastPathname) {
            lastPathname = location.pathname;
            document.getElementById(BUTTON_ID)?.remove();
            document.getElementById(MODAL_ID)?.remove();
        }
        injectButton();
    }

    function scheduleRouteCheck() {
        if (routeCheckScheduled) return;
        routeCheckScheduled = true;
        requestAnimationFrame(() => {
            routeCheckScheduled = false;
            handleRouteChange();
        });
    }

    const observer = new MutationObserver(scheduleRouteCheck);
    observer.observe(document.documentElement, { childList: true, subtree: true });
    handleRouteChange();
    console.log(`${LOG} Модуль готов.`);
};

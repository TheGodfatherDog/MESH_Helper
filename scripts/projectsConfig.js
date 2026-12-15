// scripts/projectsConfig.js — Реестр платформ и общие API-утилиты МЭШ / Моя Школа

(function (global) {
    'use strict';

    // Список проектов и образовательных платформ
    const MESH_PROJECTS = [
        // --- 1. Основные столичные и подмосковные проекты ---
        {
            id: 'mosreg',
            name: 'Моя Школа (Московская область)',
            domain: 'authedu.mosreg.ru',
            apiBase: 'https://authedu.mosreg.ru',
            aliases: ['myschool.mosreg.ru']
        },
        {
            id: 'mesh',
            name: 'МЭШ (Москва)',
            domain: 'school.mos.ru',
            apiBase: 'https://school.mos.ru',
            aliases: ['dnevnik.mos.ru']
        },

        // --- 2. Региональные сегменты «Моя Школа» на платформе МЭШ ---
        {
            id: 'kaluga',
            name: 'Моя Школа (Калужская область)',
            domain: 'education.admoblkaluga.ru',
            apiBase: 'https://education.admoblkaluga.ru'
        },
        {
            id: 'tatarstan',
            name: 'Моя Школа (Республика Татарстан)',
            domain: 'ms-edu.tatar.ru',
            apiBase: 'https://ms-edu.tatar.ru'
        },
        {
            id: 'dagestan',
            name: 'Моя Школа (Республика Дагестан)',
            domain: 'myschool.05edu.ru',
            apiBase: 'https://myschool.05edu.ru'
        },
        {
            id: 'tyumen',
            name: 'Моя Школа (Тюменская область)',
            domain: 'myschool.72to.ru',
            apiBase: 'https://myschool.72to.ru'
        },
        {
            id: 'yanao',
            name: 'Моя Школа (Ямало-Ненецкий АО)',
            domain: 'school.yanao.ru',
            apiBase: 'https://school.yanao.ru'
        },
        {
            id: 'vologda',
            name: 'Моя Школа (Вологодская область)',
            domain: 'dnevnik.edu35.ru',
            apiBase: 'https://dnevnik.edu35.ru'
        },
        {
            id: 'bashkortostan',
            name: 'Моя Школа (Республика Башкортостан)',
            domain: 'dnevnik.edurb.ru',
            apiBase: 'https://dnevnik.edurb.ru'
        },
        {
            id: 'tver',
            name: 'Моя Школа (Тверская область)',
            domain: 'dnevnik.tvobr.ru',
            apiBase: 'https://dnevnik.tvobr.ru'
        },
        {
            id: 'murmansk',
            name: 'Моя Школа (Мурманская область)',
            domain: 'edu.mso51.ru',
            apiBase: 'https://edu.mso51.ru'
        },
        {
            id: 'karelia',
            name: 'Моя Школа (Республика Карелия)',
            domain: 'karelia.minedu.ru',
            apiBase: 'https://karelia.minedu.ru'
        },

        // --- 3. Федеральный шлюз ---
        {
            id: 'federal',
            name: 'ФГИС «Моя Школа» (Федеральный)',
            domain: 'myschool.edu.ru',
            apiBase: 'https://myschool.edu.ru'
        }
    ];

    /**
     * Поиск объекта проекта по домену / хосту / URL
     * @param {string} hostOrUrl
     * @returns {Object|null}
     */
    function findProjectByHost(hostOrUrl) {
        if (!hostOrUrl) return null;
        const clean = String(hostOrUrl).toLowerCase().replace(/^[a-z]+:\/\//i, '').split('/')[0].split(':')[0];
        return MESH_PROJECTS.find(p => [p.domain, ...(p.aliases || [])].some(d => clean === d.toLowerCase() || clean.endsWith('.' + d.toLowerCase()))) || null;
    }

    /**
     * Возвращает текущий проект в контексте DOM (контентный скрипт)
     * @returns {Object|null}
     */
    function getCurrentProject() {
        if (typeof window !== 'undefined' && window.location?.hostname) {
            return findProjectByHost(window.location.hostname);
        }
        return null;
    }

    /**
     * Возвращает базовый URL API (origin без завершающего слеша)
     * Например: "https://school.mos.ru" или "https://authedu.mosreg.ru".
     * Если проект не найден в списке, безопасно возвращает window.location.origin
     * @param {string} [host] - Опциональный хост для поиска
     * @returns {string}
     */
    function getMeshApiBase(host) {
        if (host) {
            const pr = findProjectByHost(host);
            if (pr && pr.apiBase) return pr.apiBase.replace(/\/$/, '');
        }

        const current = getCurrentProject();
        if (current && current.apiBase) {
            return current.apiBase.replace(/\/$/, '');
        }

        // Автоматический fallback: берем текущий origin страницы
        if (typeof window !== 'undefined' && window.location?.origin && window.location.origin !== 'null') {
            return window.location.origin.replace(/\/$/, '');
        }

        return 'https://authedu.mosreg.ru';
    }

    /**
     * Возвращает массив URL-паттернов для перехватчика webRequest в background.js
     * @returns {string[]}
     */
    function getMeshWebRequestUrls() {
        const urls = new Set(["*://authedu.mosreg.ru/api/*", "*://school.mos.ru/api/*", "*://*.mosreg.ru/api/*", "*://*.mos.ru/api/*"]);
        MESH_PROJECTS.forEach(p => [p.domain, ...(p.aliases || [])].forEach(d => d && urls.add(`*://${d}/api/*`)));
        return Array.from(urls);
    }

    /**
     * Возвращает список всех зарегистрированных доменов
     * @returns {string[]}
     */
    function getAllProjectDomains() {
        const domains = new Set();
        MESH_PROJECTS.forEach(p => {
            if (p.domain) domains.add(p.domain);
            if (Array.isArray(p.aliases)) p.aliases.forEach(a => domains.add(a));
        });
        return Array.from(domains);
    }

    /**
     * Асинхронно получает ID текущей вкладки Chrome
     * @returns {Promise<number|null>}
     */
    async function getMeshTabId() {
        if (typeof window === 'undefined') return null;
        if (window.__msh_tab_id) return window.__msh_tab_id;
        try {
            const cached = sessionStorage.getItem('msh_tab_id');
            if (cached && /^\d+$/.test(cached)) {
                window.__msh_tab_id = Number(cached);
                return window.__msh_tab_id;
            }
        } catch (e) {}

        try {
            if (typeof chrome !== 'undefined' && chrome.runtime?.sendMessage) {
                const res = await new Promise(resolve => {
                    chrome.runtime.sendMessage({ action: 'getTabId' }, r => {
                        if (chrome.runtime.lastError) resolve(null);
                        else resolve(r);
                    });
                });
                if (res?.tabId) {
                    window.__msh_tab_id = res.tabId;
                    try { sessionStorage.setItem('msh_tab_id', String(res.tabId)); } catch (e) {}
                    return res.tabId;
                }
            }
        } catch (e) {}
        return null;
    }

    /**
     * Возвращает авторизационные данные для текущей вкладки / проекта
     * Приоритет:
     * 1) Токен конкретной вкладки (tabId)
     * 2) Токен проекта (например, 'mesh' или 'mosreg')
     * 3) Токен хоста API или текущей страницы
     * 4) Локальные хранилища вкладки (sessionStorage/localStorage)
     * 5) Глобальный currentBearerToken (fallback)
     * @returns {Promise<{token: string, profileId: string, aid: string, isMesh: boolean, projectId: string}>}
     */
    async function getMeshAuthSession() {
        const proj = (typeof getCurrentProject === 'function') ? getCurrentProject() : null;
        const projId = proj?.id || '';
        const host = (typeof window !== 'undefined' && window.location?.hostname) ? window.location.hostname : '';
        let apiHost = '';
        try {
            if (typeof getMeshApiBase === 'function') apiHost = new URL(getMeshApiBase()).hostname;
        } catch (e) {}
        if (!apiHost) apiHost = host;

        const tabId = await getMeshTabId();
        let token = null, profileId = '', aid = '';

        try {
            if (typeof chrome !== 'undefined' && chrome.storage?.session) {
                const prefixes = [tabId ? `tab_${tabId}` : null, projId ? `proj_${projId}` : null, apiHost, host !== apiHost ? host : null, ''].filter(p => p !== null);
                const keys = ['currentBearerToken', 'currentProfileId', 'currentAid'];
                prefixes.forEach(p => { if (p) keys.push(`token_${p}`, `profileId_${p}`, `aid_${p}`); });

                const data = await chrome.storage.session.get(keys);
                for (const p of prefixes) {
                    if (!token && data[p ? `token_${p}` : 'currentBearerToken']) token = data[p ? `token_${p}` : 'currentBearerToken'];
                    if (!profileId && data[p ? `profileId_${p}` : 'currentProfileId']) profileId = data[p ? `profileId_${p}` : 'currentProfileId'];
                    if (!aid && data[p ? `aid_${p}` : 'currentAid']) aid = data[p ? `aid_${p}` : 'currentAid'];
                    if (token && profileId && aid) break;
                }
            }
        } catch (e) {
            console.warn('[МЭШ][projectsConfig] Ошибка чтения chrome.storage.session:', e);
        }

        return {
            token: token ? String(token).replace(/^Bearer\s+/i, '').trim() : '',
            profileId: profileId ? String(profileId).trim() : '',
            aid: aid ? String(aid).trim() : '',
            isMesh: projId === 'mesh',
            projectId: projId
        };
    }

    function getMeshActiveTeacher(storageData) {
        // 1. Изолированное хранилище вкладки
        if (typeof sessionStorage !== 'undefined') {
            const t = sessionStorage.getItem('msh_active_teacher');
            if (t && t.trim()) return t.trim();
        }
        // 2. Память текущей вкладки
        if (typeof window !== 'undefined' && window.__msh_active_teacher) {
            return window.__msh_active_teacher;
        }
        // 3. Учитель для конкретного проекта (из storageData)
        const proj = (typeof getCurrentProject === 'function') ? getCurrentProject() : null;
        if (proj && storageData && storageData[`activeTeacher_${proj.id}`]) {
            return storageData[`activeTeacher_${proj.id}`];
        }
        // 4. Общий fallback
        return storageData?.activeTeacher || '';
    }

    // === КЭШИ И ЦЕНТРАЛИЗОВАННОЕ ОПРЕДЕЛЕНИЕ УЧЕБНОГО ГОДА / ПОРОГОВ ОКРУГЛЕНИЯ ===
    const sessionInfoCache = new Map();
    const sessionInfoInFlight = new Map();
    const academicYearsCache = new Map();
    const academicYearsInFlight = new Map();
    const roundingCache = new Map();
    const roundingInFlight = new Map();
    const roundingLoggedKeys = new Set();
    let lastLoggedAid = '';

    const DEFAULT_ROUNDING = Object.freeze({
        min3: 2.51,
        min4: 3.51,
        min5: 4.51,
        max2: 2.50,
        max3: 3.50,
        max4: 4.50,
        raw3: 2.5,
        raw4: 3.5,
        raw5: 4.5,
        isFallback: true
    });

    function memoAsync(cache, inFlight, key, fn) {
        if (cache.has(key)) return Promise.resolve(cache.get(key));
        if (inFlight.has(key)) return inFlight.get(key);
        const p = Promise.resolve().then(fn).then(val => {
            if (val !== null && val !== undefined && (!Array.isArray(val) || val.length > 0)) cache.set(key, val);
            return val;
        }).finally(() => inFlight.delete(key));
        inFlight.set(key, p);
        return p;
    }

    async function getMeshSessionInfo(opts = {}) {
        const apiBase = (opts.apiBase || getMeshApiBase()).replace(/\/$/, '');
        let token = opts.token || '', profileId = opts.profileId || '';
        if (!token) {
            const auth = await getMeshAuthSession();
            token = auth?.token || '';
            if (!profileId) profileId = auth?.profileId || '';
        }
        if (!token) return null;

        return memoAsync(sessionInfoCache, sessionInfoInFlight, `${apiBase}|${token.slice(-16)}`, async () => {
            try {
                const res = await fetch(`${apiBase}/api/ej/acl/v1/sessions`, {
                    method: 'POST',
                    headers: {
                        accept: 'application/json',
                        'content-type': 'application/json',
                        authorization: `Bearer ${token}`,
                        ...(profileId ? { 'profile-id': String(profileId) } : {}),
                        'x-mes-subsystem': 'teacherweb',
                        'x-mes-hostid': '9',
                        'x-mes-roleid': '9'
                    },
                    body: JSON.stringify({ auth_token: token })
                });
                if (!res.ok) return null;
                const d = await res.json();
                const t = d.profiles?.find(pr => pr.type === 'teacher' || pr.profile_type === 'teacher') || d.profiles?.[0];
                return {
                    raw: d,
                    profileId: String(t?.id || t?.profile_id || d.profile_id || profileId || ''),
                    schoolId: t?.school_id || t?.organization_id || d.school_id || null,
                    organizationId: t?.organization_id || d.organization_id || null,
                    rawSchoolId: t?.school_id || d.school_id || null,
                    lastName: d.last_name || '',
                    firstName: d.first_name || '',
                    middleName: d.middle_name || ''
                };
            } catch (e) { return null; }
        });
    }

    async function getMeshAcademicYears(opts = {}) {
        const apiBase = (opts.apiBase || getMeshApiBase()).replace(/\/$/, '');
        return memoAsync(academicYearsCache, academicYearsInFlight, apiBase, async () => {
            const storageKey = `mesh_academic_years_${apiBase}`;
            try {
                if (typeof chrome !== 'undefined' && chrome.storage?.session) {
                    const stored = await chrome.storage.session.get(storageKey);
                    if (Array.isArray(stored?.[storageKey]) && stored[storageKey].length > 0) return stored[storageKey];
                }
            } catch (e) {}

            let token = opts.token || '', profileId = opts.profileId || '';
            if (!token) {
                const auth = await getMeshAuthSession();
                token = auth?.token || '';
                if (!profileId) profileId = auth?.profileId || '';
            }
            if (!token) return [];

            try {
                // ВАЖНО (API.md 0.2): на /academic_years НЕЛЬЗЯ передавать заголовок aid
                const res = await fetch(`${apiBase}/api/ej/core/teacher/v1/academic_years`, {
                    headers: {
                        authorization: `Bearer ${token}`,
                        ...(profileId ? { 'profile-id': String(profileId) } : {}),
                        'x-mes-subsystem': 'teacherweb', 'x-mes-hostid': '9', 'x-mes-roleid': '9', accept: 'application/json'
                    }
                });
                if (!res.ok) return [];
                const data = await res.json();
                const list = Array.isArray(data) ? data : (data?.academic_years || data?.data || []);
                if (list.length > 0 && typeof chrome !== 'undefined' && chrome.storage?.session) {
                    chrome.storage.session.set({ [storageKey]: list }).catch(() => {});
                }
                return list;
            } catch (e) { return []; }
        });
    }

    async function resolveMeshAcademicYearId(preferredAid, opts = {}) {
        const validAid = v => {
            const s = String(v ?? '').trim();
            const n = Number(s);
            return /^\d+$/.test(s) && n > 0 && n < 1000 ? s : '';
        };

        const years = await getMeshAcademicYears(opts);
        const findYear = id => (years || []).find(y => String(y.id) === String(id)) || null;

        let aid = '';
        let yearName = '';
        let source = '';

        // Приоритет 1: URL страницы (если id есть в справочнике)
        if (typeof window !== 'undefined' && window.location?.search) {
            const urlAid = validAid(new URLSearchParams(window.location.search).get('academic_year_id'));
            const hit = urlAid ? findYear(urlAid) : null;
            if (hit) {
                aid = String(hit.id);
                yearName = hit.name || '';
                source = 'url_query';
            }
        }

        // Приоритет 2: Селектор года в левом меню МЭШ (сравнение пары 4-значных чисел 20xx)
        if (!aid && typeof document !== 'undefined') {
            const selEl = document.querySelector('[data-test-id="selectAcademicYear"], [data-test-component="selectAcademicYear"]');
            const rawText = (selEl?.textContent || selEl?.value || '').trim();
            const nums = rawText.match(/20\d{2}/g);
            if (nums && nums.length >= 2) {
                const [y1, y2] = nums;
                const hit = years.find(y => {
                    const yn = String(y.name || '').match(/20\d{2}/g);
                    return yn && yn.length >= 2 && yn[0] === y1 && yn[1] === y2;
                });
                if (hit?.id) {
                    aid = String(hit.id);
                    yearName = hit.name || '';
                    source = 'dom_selector';
                }
            }
        }

        // Приоритет 3: Последний сетевой запрос самой страницы МЭШ к /api/ej/
        if (!aid && typeof performance !== 'undefined' && typeof performance.getEntriesByType === 'function') {
            try {
                const entries = performance.getEntriesByType('resource');
                for (let i = entries.length - 1; i >= 0; i--) {
                    const name = entries[i]?.name || '';
                    if (!name.includes('/api/ej/')) continue;
                    const m = name.match(/[?&]academic_year_id=(\d+)/);
                    const pAid = m ? validAid(m[1]) : '';
                    const hit = pAid ? findYear(pAid) : null;
                    if (hit) {
                        aid = String(hit.id);
                        yearName = hit.name || '';
                        source = 'performance_resource';
                        break;
                    }
                }
            } catch (e) {}
        }

        // Приоритет 4: Текущий учебный год из API
        if (!aid) {
            const cur = years.find(y => y.current_year === true || y.current_year === 'true');
            if (cur?.id) {
                aid = String(cur.id);
                yearName = cur.name || '';
                source = 'api_current_year';
            }
        }

        // Приоритет 5: Fallback (preferredAid только если есть в списке /academic_years, иначе "14")
        if (!aid) {
            const pref = validAid(preferredAid);
            const hit = pref ? findYear(pref) : null;
            if (hit) {
                aid = String(hit.id);
                yearName = hit.name || '';
                source = 'preferred_aid';
            } else {
                aid = '14';
                yearName = findYear('14')?.name || '';
                source = 'fallback';
            }
        }

        if (String(aid) !== lastLoggedAid) {
            lastLoggedAid = String(aid);
            console.log('[МЭШ][projectsConfig][API] Активный учебный год (aid):', { aid: String(aid), yearName, source });
        }

        return String(aid);
    }

    function normalizeRoundingLimits(raw) {
        if (!raw || typeof raw !== 'object') return null;
        const arr = Array.isArray(raw) ? raw : (Array.isArray(raw.data) ? raw.data : null);
        const item = arr ? (arr.find(x => x && (x.rounding_limits_for_final_marks_response || x.rounding_limits_for_final_marks || x.rounding_limits_for_estimates_for_3 !== undefined)) || arr[0]) : (raw.data || raw);
        const r = item?.rounding_limits_for_final_marks_response || item?.rounding_limits_for_final_marks || item;
        const l3 = Number(r?.rounding_limits_for_estimates_for_3), l4 = Number(r?.rounding_limits_for_estimates_for_4), l5 = Number(r?.rounding_limits_for_estimates_for_5);
        if (!Number.isFinite(l3) || !Number.isFinite(l4) || !Number.isFinite(l5) || !(l3 > 1 && l3 < l4 && l4 < l5 && l5 < 5)) return null;
        const f = lim => Math.abs((lim * 10) % 10 - 5) < 1e-6
            ? { min: Number((lim + 0.01).toFixed(2)), max: Number(lim.toFixed(2)) }
            : { min: Number(lim.toFixed(2)), max: Number((lim - 0.01).toFixed(2)) };
        const [t3, t4, t5] = [f(l3), f(l4), f(l5)];
        return { min3: t3.min, min4: t4.min, min5: t5.min, max2: t3.max, max3: t4.max, max4: t5.max, raw3: l3, raw4: l4, raw5: l5, isFallback: false };
    }

    async function getMeshSchoolRounding(schoolId, aid, opts = {}) {
        const effectiveAid = await resolveMeshAcademicYearId(aid, opts);
        const info = await getMeshSessionInfo(opts);
        const orgIds = [...new Set([schoolId, info?.organizationId, info?.schoolId, info?.rawSchoolId].filter(Boolean).map(String))];
        if (!orgIds.length) {
            const fbKey = `no_school_${effectiveAid}`;
            if (!roundingLoggedKeys.has(fbKey)) {
                roundingLoggedKeys.add(fbKey);
                console.log('[МЭШ][Rounding][FALLBACK] Настройки округления школы не заданы, используются стандартные пороги (2.50 / 3.50 / 4.50)');
            }
            return DEFAULT_ROUNDING;
        }

        const cacheKey = `${orgIds[0]}_${effectiveAid}`;
        return memoAsync(roundingCache, roundingInFlight, cacheKey, async () => {
            const apiBase = (opts.apiBase || getMeshApiBase()).replace(/\/$/, '');
            let token = opts.token || '', profileId = opts.profileId || info?.profileId || '';
            if (!token) {
                const auth = await getMeshAuthSession();
                token = auth?.token || '';
                if (!profileId) profileId = auth?.profileId || '';
            }
            if (!token) return DEFAULT_ROUNDING;

            for (const orgId of orgIds) {
                for (const sub of ['teacherweb', 'teachermp', 'journalw']) {
                    try {
                        const res = await fetch(`${apiBase}/api/ej/core/teacher/v1/school_settings/get_setting?organization_id=${orgId}&academic_year_id=${effectiveAid}`, {
                            headers: {
                                authorization: `Bearer ${token}`, ...(profileId ? { 'profile-id': String(profileId) } : {}),
                                aid: String(effectiveAid), 'x-mes-subsystem': sub, 'x-mes-hostid': '9', 'x-mes-roleid': '9', accept: 'application/json'
                            }
                        });
                        if (res.ok) {
                            const normalized = normalizeRoundingLimits(await res.json());
                            if (normalized) {
                                if (!roundingLoggedKeys.has(cacheKey)) {
                                    roundingLoggedKeys.add(cacheKey);
                                    console.log('[МЭШ][Rounding][API] Пороги округления загружены из настроек школы:', normalized);
                                }
                                return normalized;
                            }
                        }
                    } catch (e) {}
                }
            }

            if (!roundingLoggedKeys.has(cacheKey)) {
                roundingLoggedKeys.add(cacheKey);
                console.log('[МЭШ][Rounding][FALLBACK] Настройки округления школы не заданы, используются стандартные пороги (2.50 / 3.50 / 4.50)');
            }
            return DEFAULT_ROUNDING;
        });
    }

    function getMeshMarkThresholds(limits) {
        if (limits && Number.isFinite(limits.min3) && Number.isFinite(limits.min4) && Number.isFinite(limits.min5)) {
            return limits;
        }
        return DEFAULT_ROUNDING;
    }

    function roundMeshMark(avg, limits) {
        if (avg === null || avg === undefined || Number.isNaN(Number(avg))) return null;
        const t = getMeshMarkThresholds(limits);
        const v = Number(Number(avg).toFixed(2));
        if (v >= t.min5) return 5;
        if (v >= t.min4) return 4;
        if (v >= t.min3) return 3;
        return 2;
    }

    function isMeshActivePoint(mark, todayIso) {
        if (!mark || mark.is_point !== true) return false;
        const pDate = normMeshIsoDate(mark.point_date);
        if (!pDate) return true;
        const tIso = todayIso || (() => {
            const d = new Date();
            return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        })();
        return pDate >= tIso;
    }

    function formatMeshPointTip(mark) {
        const iso = normMeshIsoDate(mark?.point_date);
        if (!iso) return 'Точка';
        const [y, m, d] = iso.split('-');
        return `Точка до ${d}.${m}.${y}`;
    }

    // Инициализируем получение tabId и отслеживание переключения учебного года в контентном скрипте
    if (typeof window !== 'undefined') {
        getMeshTabId().catch(() => {});
        if (typeof document !== 'undefined') {
            let lastYearSelectorText = '';
            document.addEventListener('click', () => {
                setTimeout(() => {
                    const el = document.querySelector('[data-test-id="selectAcademicYear"], [data-test-component="selectAcademicYear"]');
                    const txt = (el?.textContent || el?.value || '').trim();
                    if (txt && txt !== lastYearSelectorText) {
                        lastYearSelectorText = txt;
                        resolveMeshAcademicYearId().catch(() => {});
                    }
                }, 350);
            }, true);
        }
    }

    const MESH_SUPS = { 1: '', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹' };
    const getMeshSup = w => MESH_SUPS[w] ?? `^${w}`;

    function normMeshIsoDate(raw) {
        if (!raw) return '';
        const p2 = n => String(n).padStart(2, '0');
        if (raw instanceof Date) return Number.isNaN(raw.getTime()) ? '' : `${raw.getFullYear()}-${p2(raw.getMonth() + 1)}-${p2(raw.getDate())}`;
        if (Array.isArray(raw) && raw.length >= 3) return `${raw[0]}-${p2(raw[1])}-${p2(raw[2])}`;
        const s = String(raw).trim();
        const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
        if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
        const ru = s.match(/^(\d{2})\.(\d{2})\.(\d{4})/);
        return ru ? `${ru[3]}-${ru[2]}-${ru[1]}` : '';
    }

    function getMeshMarkColor(avg, limits) {
        if (avg === null || avg === undefined || Number.isNaN(Number(avg))) return { bg: '#f1f5f9', color: '#64748b', border: '#e2e8f0', text: '—' };
        const n = Number(avg), m = roundMeshMark(n, limits), text = n.toFixed(2);
        if (m === 5) return { bg: '#dcfce7', color: '#15803d', border: '#bbf7d0', text };
        if (m === 4) return { bg: '#e0f2fe', color: '#0369a1', border: '#bae6fd', text };
        if (m === 3) return { bg: '#fef3c7', color: '#b45309', border: '#fde68a', text };
        return { bg: '#fee2e2', color: '#b91c1c', border: '#fecaca', text };
    }

    const MESH_PERIOD_META = {
        quarter:   { kind: 'quarter',   singular: 'четверть',  plural: 'четверти',  short: 'ч.',   genitive: 'за четверть' },
        trimester: { kind: 'trimester', singular: 'триместр',  plural: 'триместры', short: 'тр.',  genitive: 'за триместр' },
        halfyear:  { kind: 'halfyear',  singular: 'полугодие', plural: 'полугодия', short: 'п/г',  genitive: 'за полугодие' },
        module:    { kind: 'module',    singular: 'модуль',    plural: 'модули',    short: 'мод.', genitive: 'за модуль' }
    };

    function parseMeshPeriods(raw) {
        const list = Array.isArray(raw) ? raw : (raw?.periods || raw?.attestation_periods || []);
        const items = (Array.isArray(list) ? list : []).reduce((acc, p) => {
            if (!p || p.deleted_at || p.is_vacation || p.is_year) return acc;
            const rawName = String(p.name || p.title || '').trim(), low = rawName.toLowerCase();
            if (/каникул|^(учебный\s+)?год$|^годов|^итогов/.test(low)) return acc;
            acc.push({
                id: p.id ?? null,
                num: Number(p.number ?? p.ordinal ?? rawName.match(/\d+/)?.[0]) || 0,
                rawName,
                startDate: normMeshIsoDate(p.begin_date || p.start_date || p.start_at),
                endDate: normMeshIsoDate(p.end_date || p.finish_date || p.stop_at)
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
        const meta = MESH_PERIOD_META[kind];
        return {
            meta,
            periodMeta: meta,
            isFallback: false,
            periods: items.map((p, i) => ({ ...p, number: i + 1, name: p.rawName || `${i + 1} ${meta.singular}`, shortName: `${i + 1} ${meta.short}` }))
        };
    }

    function buildMeshFallbackPeriods(marks = []) {
        const d0 = (marks || []).map(m => normMeshIsoDate(m?.date || m?.lesson_date)).filter(Boolean).sort()[0];
        const now = new Date();
        const y = d0 ? (+d0.slice(5, 7) >= 8 ? +d0.slice(0, 4) : +d0.slice(0, 4) - 1) : (now.getMonth() >= 8 ? now.getFullYear() : now.getFullYear() - 1);
        const ny = y + 1, feb = ((ny % 4 === 0 && ny % 100 !== 0) || ny % 400 === 0) ? 29 : 28, meta = MESH_PERIOD_META.trimester;
        return {
            meta,
            periodMeta: meta,
            isFallback: true,
            periods: [
                { id: null, number: 1, num: 1, rawName: '', name: '1 триместр', shortName: '1 тр.', startDate: `${y}-09-01`, endDate: `${y}-11-30` },
                { id: null, number: 2, num: 2, rawName: '', name: '2 триместр', shortName: '2 тр.', startDate: `${y}-12-01`, endDate: `${ny}-02-${feb}` },
                { id: null, number: 3, num: 3, rawName: '', name: '3 триместр', shortName: '3 тр.', startDate: `${ny}-03-01`, endDate: `${ny}-05-31` }
            ]
        };
    }

    function matchMeshMarkPeriod(mark, periods) {
        if (!periods?.length || !mark) return null;
        if (typeof mark === 'object') {
            const pid = mark.attestation_period_id ?? mark.study_period_id ?? mark.period_id;
            if (pid != null) {
                const hit = periods.find(p => p.id != null && String(p.id) === String(pid));
                if (hit) return hit;
            }
        }
        const iso = normMeshIsoDate(typeof mark === 'string' ? mark : (mark.date || mark.lesson_date || mark.created_at));
        if (!iso) return null;
        return periods.find(p => p.startDate && p.endDate && iso >= p.startDate && iso <= p.endDate)
            || [...periods].reverse().find(p => p.startDate && iso >= p.startDate)
            || periods[0];
    }

    function detectMeshActivePeriod(periods, marks = []) {
        if (!periods?.length) return null;
        const today = normMeshIsoDate(new Date());
        const cur = periods.find(p => p.startDate && p.endDate && today >= p.startDate && today <= p.endDate)
            || [...periods].reverse().find(p => p.startDate && today >= p.startDate);
        if (cur) return cur.number;
        const nums = (marks || []).map(m => matchMeshMarkPeriod(m, periods)?.number).filter(Boolean);
        return nums.length ? Math.max(...nums) : periods[0].number;
    }

    // =========================================================================
    // ВНЕУРОЧНАЯ ДЕЯТЕЛЬНОСТЬ (EC / ВД — /api/ej/ec/teacher/v1/...)
    // =========================================================================
    const ecArr = (d, k) => (Array.isArray(d) ? d : (d?.[k] || d?.data || []));

    const MeshEcApi = {
        _roomCache: new Map(),

        isEcJournalUrl: (url = (typeof location !== 'undefined' ? location.href : '')) =>
            /\/ec\/journal(?:\/|$|\?)/i.test(url) || /\/journal\/(?:ec|extracurricular|vd)\//i.test(url) || /\/(?:ec_journal|extracurricular)\//i.test(url),

        async ecFetchJson(url, { method = 'GET', headers = {}, body = null, signal = null, timeoutMs = 6000 } = {}) {
            const trySub = async (sub) => {
                const ctrl = new AbortController(), tid = setTimeout(() => ctrl.abort(), timeoutMs);
                const onAbort = () => ctrl.abort();
                if (signal) {
                    if (signal.aborted) { clearTimeout(tid); throw new DOMException('Aborted', 'AbortError'); }
                    signal.addEventListener('abort', onAbort, { once: true });
                }
                try {
                    const reqHeaders = { ...headers, 'x-mes-subsystem': sub, accept: 'application/json', ...(body ? { 'content-type': 'application/json' } : {}) };
                    const res = await fetch(url, { method, headers: reqHeaders, body: body ? JSON.stringify(body) : undefined, signal: ctrl.signal });
                    const totalPages = Math.max(1, parseInt(res.headers.get('x-pagination-total-pages') || '1', 10) || 1);
                    return res.ok ? { ok: true, status: res.status, data: await res.json().catch(() => null), totalPages } : { ok: false, status: res.status, data: null, totalPages };
                } finally {
                    clearTimeout(tid);
                    if (signal) signal.removeEventListener('abort', onAbort);
                }
            };
            try {
                let r = await trySub('teachermp');
                return (!r.ok && r.status !== 404) ? await trySub('journalw') : r;
            } catch (e) {
                if (e?.name === 'AbortError' && signal?.aborted) throw e;
                return { ok: false, status: 0, data: null, totalPages: 1 };
            }
        },

        async fetchGroupById({ apiBase, groupId, headers = {}, signal = null }) {
            const r = (apiBase && groupId) ? await MeshEcApi.ecFetchJson(`${apiBase}/api/ej/ec/teacher/v1/ec_groups/${groupId}`, { headers, signal }) : null;
            return r?.ok ? r.data : null;
        },

        async fetchAttendances({ apiBase, ecGroupId, dateFrom, dateTo, headers = {}, signal = null }) {
            if (!apiBase || !ecGroupId) return [];
            const q = new URLSearchParams({ ec_group_ids: String(ecGroupId), per_page: '500', ...(dateFrom ? { begin_date: dateFrom } : {}), ...(dateTo ? { end_date: dateTo } : {}) });
            const r = await MeshEcApi.ecFetchJson(`${apiBase}/api/ej/ec/teacher/v1/ec_attendances?${q}`, { headers, signal });
            return r.ok ? ecArr(r.data, 'ec_attendances') : [];
        },

        normalizeEcScheduleItem(item) {
            const hm = s => { const m = String(s || '').match(/(\d{1,2}):(\d{2})/); return m ? [Number(m[1]), Number(m[2])] : null; };
            const tB = hm(item.begin_time), tE = hm(item.end_time);
            const grp = String(item.ec_group_name || '').trim();
            return {
                id: item.id, is_extracurricular: true,
                date: normMeshIsoDate(item.date) || item.date, time: tB || [0, 0],
                duration: (tB && tE) ? Math.max(15, (tE[0] * 60 + tE[1]) - (tB[0] * 60 + tB[1])) : 40,
                study_ordinal: null, lesson_number: null, ec_ordinal: item.ordinal || null,
                group_id: item.ec_group_id || null, group_name: grp,
                subject_name: String(item.ec_course_name || grp || 'Внеурочная деятельность').trim(),
                teacher_name: String(item.teacher_name || '').trim(),
                room_id: item.room_id || null,
                room_number: item.room_number || null,
                room_name: item.room_name || null,
                building_id: item.building_id || null, teacher_id: item.teacher_id || null,
                class_unit_ids: Array.isArray(item.class_unit_ids) ? item.class_unit_ids.filter(Boolean) : []
            };
        },

        async resolveRooms({ apiBase, roomIds = [], headers = {}, signal = null }) {
            const ids = [...new Set((Array.isArray(roomIds) ? roomIds : []).map(Number).filter(Boolean))];
            const miss = ids.filter(id => !MeshEcApi._roomCache.has(id));
            if (apiBase && miss.length) {
                for (let i = 0; i < miss.length; i += 50) {
                    const chunk = miss.slice(i, i + 50);
                    const ctrl = new AbortController(), tid = setTimeout(() => ctrl.abort(), 6000);
                    const onAbort = () => ctrl.abort();
                    if (signal) {
                        if (signal.aborted) { clearTimeout(tid); throw new DOMException('Aborted', 'AbortError'); }
                        signal.addEventListener('abort', onAbort, { once: true });
                    }
                    try {
                        const res = await fetch(`${apiBase}/api/ej/core/teacher/v1/rooms?ids=${chunk.join(',')}`, {
                            headers: { ...headers, 'x-mes-subsystem': 'teacherweb', accept: 'application/json' },
                            signal: ctrl.signal
                        });
                        if (res.ok) {
                            const data = await res.json().catch(() => null);
                            ecArr(data, 'rooms').forEach(r => {
                                if (r?.id) MeshEcApi._roomCache.set(Number(r.id), String(r.number || r.name || '').trim());
                            });
                        }
                    } catch (e) {
                        if (e?.name === 'AbortError' && signal?.aborted) throw e;
                    } finally {
                        clearTimeout(tid);
                        if (signal) signal.removeEventListener('abort', onAbort);
                    }
                }
            }
            const out = new Map();
            ids.forEach(id => {
                const v = MeshEcApi._roomCache.get(id);
                if (v) out.set(id, v);
            });
            return out;
        },

        async loadSchedule({ apiBase, aid, teacherId = null, classUnitIds = null, className = '', from, to, headers = {}, signal = null }) {
            if (!apiBase || !aid || !from) return [];
            const q = new URLSearchParams({ academic_year_id: String(aid), begin_date: from, per_page: '400', ...(to ? { end_date: to } : {}) });
            if (teacherId) q.set('teacher_id', String(teacherId));
            if (Array.isArray(classUnitIds)) {
                const cIds = [...new Set(classUnitIds.map(Number).filter(Boolean))];
                if (!cIds.length) return [];
                q.set('class_unit_ids', cIds.join(','));
            }

            const all = [];
            for (let page = 1; page <= 5; page++) {
                q.set('page', String(page));
                const r = await MeshEcApi.ecFetchJson(`${apiBase}/api/ej/ec/teacher/v1/ec_schedule_items?${q}`, { headers, signal });
                if (!r.ok || !r.data) break;
                const list = ecArr(r.data, 'ec_schedule_items');
                all.push(...list);
                if (page >= r.totalPages || !list.length) break;
            }
            const normCls = String(className || '').trim().toUpperCase().replace(/_/g, '-').replace(/\s+/g, '');
            return all
                .filter(it => {
                    if (!it || it.cancelled || it.is_canceled || it.deleted_at) return false;
                    const d = normMeshIsoDate(it.date);
                    if ((from && d && d < from) || (to && d && d > to)) return false;
                    if (normCls && (it.class_unit_ids?.length || 0) > 1) {
                        const tokens = String(it.ec_group_name || '').match(/\b\d{1,2}[-_][А-Яа-яA-Za-z0-9]+\b/g);
                        if (tokens?.length && !tokens.some(t => t.toUpperCase().replace(/_/g, '-') === normCls)) return false;
                    }
                    return true;
                })
                .map(it => MeshEcApi.normalizeEcScheduleItem(it));
        }
    };

    // =========================================================================
    // ЕДИНЫЙ ЦЕНТР УВЕДОМЛЕНИЙ (TOAST MANAGER & MODAL CONFIRM)
    // =========================================================================
    const MeshUI = {
        toast(message, type = 'info', opts = {}) {
            if (typeof document === 'undefined' || !document.body) return;
            const icons = { info: 'ℹ️', success: '✅', warning: '⚠️', error: '❌' };
            const normType = icons[type] ? type : 'info';
            let box = document.getElementById('mshhlpr-toast-container');
            if (!box) {
                box = document.createElement('div');
                box.id = 'mshhlpr-toast-container';
                document.body.appendChild(box);
            }
            while (box.children.length >= 5) {
                box.firstElementChild?.remove();
            }

            const toast = document.createElement('div');
            toast.className = `mshhlpr-toast mshhlpr-toast-${normType}`;

            const iconEl = document.createElement('span');
            iconEl.className = 'mshhlpr-toast-icon';
            iconEl.textContent = icons[normType];

            const textEl = document.createElement('span');
            textEl.className = 'mshhlpr-toast-text';
            textEl.textContent = String(message ?? '');

            const closeBtn = document.createElement('button');
            closeBtn.type = 'button';
            closeBtn.className = 'mshhlpr-toast-close';
            closeBtn.setAttribute('aria-label', 'Закрыть');
            closeBtn.textContent = '×';

            toast.append(iconEl, textEl, closeBtn);
            box.appendChild(toast);

            const duration = Number(opts.duration) > 0 ? Number(opts.duration) : (normType === 'error' ? 5500 : 4200);
            let timer = null, closed = false;
            const remove = () => {
                if (closed) return;
                closed = true;
                clearTimeout(timer);
                toast.classList.add('mshhlpr-toast-hide');
                setTimeout(() => toast.remove(), 220);
            };
            const startTimer = () => {
                clearTimeout(timer);
                timer = setTimeout(remove, duration);
            };
            closeBtn.onclick = remove;
            toast.addEventListener('mouseenter', () => clearTimeout(timer));
            toast.addEventListener('mouseleave', startTimer);
            startTimer();
        },

        confirm(message, opts = {}) {
            if (typeof document === 'undefined' || !document.body) return Promise.resolve(false);
            const {
                title = 'Подтверждение',
                confirmText = 'Подтвердить',
                cancelText = 'Отмена',
                danger = false
            } = opts;

            return new Promise(resolve => {
                const overlay = document.createElement('div');
                overlay.className = 'mshhlpr-modal-overlay mshhlpr-confirm-overlay';

                const modal = document.createElement('div');
                modal.className = 'mshhlpr-modal-content mshhlpr-confirm-modal';

                const header = document.createElement('div');
                header.className = `mshhlpr-modal-header${danger ? ' mshhlpr-confirm-header-danger' : ''}`;
                const titleEl = document.createElement('span');
                titleEl.textContent = String(title);
                const xBtn = document.createElement('button');
                xBtn.type = 'button';
                xBtn.className = 'mshhlpr-modal-close';
                xBtn.textContent = '×';
                header.append(titleEl, xBtn);

                const body = document.createElement('div');
                body.className = 'mshhlpr-confirm-body';
                body.textContent = String(message ?? '');

                const footer = document.createElement('div');
                footer.className = 'mshhlpr-confirm-footer';
                const cancelBtn = document.createElement('button');
                cancelBtn.type = 'button';
                cancelBtn.className = 'mshhlpr-confirm-btn mshhlpr-confirm-btn-cancel';
                cancelBtn.textContent = String(cancelText);
                const okBtn = document.createElement('button');
                okBtn.type = 'button';
                okBtn.className = `mshhlpr-confirm-btn ${danger ? 'mshhlpr-confirm-btn-danger' : 'mshhlpr-confirm-btn-ok'}`;
                okBtn.textContent = String(confirmText);
                footer.append(cancelBtn, okBtn);

                modal.append(header, body, footer);
                overlay.appendChild(modal);
                document.body.appendChild(overlay);

                let done = false;
                const finish = res => {
                    if (done) return;
                    done = true;
                    document.removeEventListener('keydown', onKeyDown, true);
                    overlay.remove();
                    resolve(res);
                };
                const onKeyDown = e => {
                    if (e.key === 'Escape') { e.preventDefault(); finish(false); }
                    else if (e.key === 'Enter') { e.preventDefault(); finish(true); }
                };

                cancelBtn.onclick = () => finish(false);
                xBtn.onclick = () => finish(false);
                okBtn.onclick = () => finish(true);
                overlay.onclick = e => { if (e.target === overlay) finish(false); };
                document.addEventListener('keydown', onKeyDown, true);
                okBtn.focus();
            });
        }
    };

    // Экспорт в глобальную область видимости (window в DOM, self в Service Worker)
    global.MESH_PROJECTS = MESH_PROJECTS;
    global.findProjectByHost = findProjectByHost;
    global.getCurrentProject = getCurrentProject;
    global.getMeshApiBase = getMeshApiBase;
    global.getApiBase = getMeshApiBase; // Глобальный алиас для всех модулей
    global.getMeshWebRequestUrls = getMeshWebRequestUrls;
    global.getAllProjectDomains = getAllProjectDomains;
    global.getMeshTabId = getMeshTabId;
    global.getMeshAuthSession = getMeshAuthSession;
    global.getMeshActiveTeacher = getMeshActiveTeacher;
    global.getMeshSessionInfo = getMeshSessionInfo;
    global.getMeshAcademicYears = getMeshAcademicYears;
    global.resolveMeshAcademicYearId = resolveMeshAcademicYearId;
    global.getMeshSchoolRounding = getMeshSchoolRounding;
    global.getMeshMarkThresholds = getMeshMarkThresholds;
    global.roundMeshMark = roundMeshMark;
    global.normMeshIsoDate = normMeshIsoDate;
    global.isMeshActivePoint = isMeshActivePoint;
    global.formatMeshPointTip = formatMeshPointTip;
    global.getMeshMarkColor = getMeshMarkColor;
    global.getMeshSup = getMeshSup;
    global.parseMeshPeriods = parseMeshPeriods;
    global.buildMeshFallbackPeriods = buildMeshFallbackPeriods;
    global.matchMeshMarkPeriod = matchMeshMarkPeriod;
    global.detectMeshActivePeriod = detectMeshActivePeriod;
    global.MeshEcApi = MeshEcApi;
    global.MeshUI = MeshUI;
    global.meshToast = MeshUI.toast;
    global.meshConfirm = MeshUI.confirm;

})(typeof window !== 'undefined' ? window : (typeof self !== 'undefined' ? self : globalThis));

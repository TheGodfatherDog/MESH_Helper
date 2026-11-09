/**
 * =============================================================================
 * Файл: scripts/projectsConfig.js
 * Назначение: Реестр поддерживаемых образовательных платформ и регионов
 *            (МЭШ, Моя Школа Московской области и других субъектов РФ).
 * =============================================================================
 * 
 * 📌 КАК ДОБАВИТЬ НОВЫЙ ПРОЕКТ ИЛИ РЕГИОН:
 * 
 * Чтобы расширение заработало на новом портале:
 * 1. Добавьте объект проекта в массив MESH_PROJECTS ниже:
 *    {
 *        id: 'region_code',                         // Уникальный ID
 *        name: 'Моя Школа (Ваш регион)',            // Название для интерфейса
 *        domain: 'myschool.your-region.ru',         // Основной домен сайта
 *        apiBase: 'https://myschool.your-region.ru' // Базовый URL для API (обычно совпадает с доменом)
 *    },
 * 
 * 2. Если домен не подходит под общие маски в manifest.json (*.mos.ru, *.mosreg.ru),
 *    добавьте его в manifest.json в разделы:
 *    - "content_scripts" -> "matches"
 *    - "host_permissions"
 *    - "web_accessible_resources" -> "matches"
 * 
 * Все API-запросы, перехват сессионных токенов и интерфейсные скрипты подхватят
 * новый домен автоматически!
 * =============================================================================
 */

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
                    const tKey = p ? `token_${p}` : 'currentBearerToken';
                    if (data[tKey]) {
                        token = data[tKey];
                        profileId = data[p ? `profileId_${p}` : 'currentProfileId'] || '';
                        aid = data[p ? `aid_${p}` : 'currentAid'] || '';
                        break;
                    }
                }
            }
        } catch (e) {
            console.warn('[МЭШ][projectsConfig] Ошибка чтения chrome.storage.session:', e);
        }

        if (!token && typeof window !== 'undefined') {
            try {
                for (const st of [window.sessionStorage, window.localStorage]) {
                    if (token || !st) continue;
                    for (let i = 0; i < st.length; i++) {
                        const k = st.key(i), v = st.getItem(k);
                        if (!token && /token|auth|bearer|jwt/i.test(k) && typeof v === 'string' && v.length > 25 && !v.startsWith('{')) {
                            token = v.replace(/^Bearer\s+/i, '').replace(/^"|"$/g, '');
                        }
                        if (!profileId && /profile/i.test(k) && /\d+/.test(v)) profileId = v.match(/\d+/)?.[0] || '';
                        if (!aid && /aid|academic_year/i.test(k) && /\d+/.test(v)) aid = v.match(/\d+/)?.[0] || '';
                    }
                }
            } catch (e) {}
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

    // Инициализируем получение tabId в контексте контентного скрипта
    if (typeof window !== 'undefined') {
        getMeshTabId().catch(() => {});
    }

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

})(typeof window !== 'undefined' ? window : (typeof self !== 'undefined' ? self : globalThis));

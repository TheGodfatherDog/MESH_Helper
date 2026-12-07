// background.js
try {
    importScripts('scripts/projectsConfig.js');
} catch (e) {
    console.warn('[МЭШ][background.js] Не удалось импортировать projectsConfig.js:', e);
}

console.log('[МЭШ][background.js] Скрипт инициализирован.');

chrome.runtime.onInstalled.addListener((details) => {
    if (details.reason === 'install') {
        console.log('[МЭШ][background.js] Расширение успешно установлено.');
        chrome.storage.local.set({ extensionEnabled: true });
    } else if (details.reason === 'update') {
        console.log('[МЭШ][background.js] Расширение обновлено до версии:', chrome.runtime.getManifest().version);
    }

    // Разрешаем контентным скриптам доступ к session storage
    if (chrome.storage.session && chrome.storage.session.setAccessLevel) {
        chrome.storage.session.setAccessLevel({ 
            accessLevel: 'TRUSTED_AND_UNTRUSTED_CONTEXTS' 
        });
    }
});

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request && request.action === 'getTabId') {
        sendResponse({ tabId: sender.tab ? sender.tab.id : null });
        return false;
    }
    if (request && request.action === 'openVprGenerator') {
        let url = chrome.runtime.getURL('scripts/VPRGenerator/vpr.html');
        const params = new URLSearchParams();
        if (sender.tab?.id) params.set('sourceTabId', String(sender.tab.id));
        if (sender.tab?.url) {
            try {
                const host = new URL(sender.tab.url).hostname;
                if (host) params.set('sourceHost', host);
            } catch {}
        }
        const qs = params.toString();
        if (qs) url += `?${qs}`;
        chrome.tabs.create({ url });
        sendResponse({ ok: true });
        return false;
    }
    return true; 
});

// Очистка сессионных токенов закрытых вкладок
if (chrome.tabs && chrome.tabs.onRemoved) {
    chrome.tabs.onRemoved.addListener((tabId) => {
        if (chrome.storage.session) {
            chrome.storage.session.remove([
                `token_tab_${tabId}`,
                `profileId_tab_${tabId}`,
                `aid_tab_${tabId}`,
                `project_tab_${tabId}`
            ]).catch(() => {});
        }
    });
}

// Синхронизация профилей учителей
chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName === 'local') {
        chrome.storage.local.get(['activeTeacher', 'profiles'], (res) => {
            const active = res.activeTeacher;
            if (!active) return;

            let profiles = res.profiles || {};
            let isChanged = false;

            if (!profiles[active]) {
                profiles[active] = {};
            }

            const keysToSync = ['extensionEnabled', 'zipScheduleEnabled'];
            keysToSync.forEach(key => {
                if (changes[key] && changes[key].newValue !== undefined) {
                    if (profiles[active][key] !== changes[key].newValue) {
                        profiles[active][key] = changes[key].newValue;
                        isChanged = true;
                    }
                }
            });

            if (isChanged) {
                chrome.storage.local.set({ profiles });
            }
        });
    }
});

// [БЕЗОПАСНО] Перехватчик пишет токен ТОЛЬКО в оперативную память (RAM)
const requestFilterUrls = (typeof getMeshWebRequestUrls === 'function')
    ? getMeshWebRequestUrls()
    : [
        "*://authedu.mosreg.ru/api/*",
        "*://school.mos.ru/api/*",
        "*://*.mosreg.ru/api/*",
        "*://*.mos.ru/api/*"
    ];

chrome.webRequest.onBeforeSendHeaders.addListener(
    (details) => {
        let authToken = null;
        let profileId = null;
        let aid = null; // ID учебного года

        if (details.requestHeaders) {
            for (const header of details.requestHeaders) {
                const name = header.name.toLowerCase();
                if (name === 'authorization') {
                    authToken = header.value; 
                }
                if (name === 'profile-id') {
                    profileId = header.value; 
                }
                if (name === 'aid') {
                    aid = header.value;
                }
            }
        }

        if (!aid && details.url && details.url.includes('/api/ej/')) {
            const m = details.url.match(/[?&]academic_year_id=(\d+)/);
            if (m) {
                const n = Number(m[1]);
                if (n > 0 && n < 1000) aid = m[1];
            }
        }

        // Записываем данные сессии строго в chrome.storage.session (RAM)
        if (authToken || aid) {
            const cleanToken = authToken ? authToken.replace(/^Bearer\s+/i, '') : '';
            let targetHost = '';
            try { targetHost = new URL(details.url).hostname; } catch (e) {}
            let initiatorHost = '';
            if (details.initiator) {
                try { initiatorHost = new URL(details.initiator).hostname; } catch (e) {}
            }
            const proj = (typeof findProjectByHost === 'function')
                ? (findProjectByHost(initiatorHost) || findProjectByHost(targetHost))
                : null;
            const projectId = proj?.id || null;

            const sessionData = {
                ...(cleanToken && { currentBearerToken: cleanToken }),
                ...(profileId && { currentProfileId: profileId }),
                ...(aid && { currentAid: aid })
            };

            const setScoped = (scope) => {
                if (!scope) return;
                if (cleanToken) {
                    sessionData[`token_${scope}`] = cleanToken;
                    if (profileId) sessionData[`profileId_${scope}`] = profileId;
                }
                if (aid) sessionData[`aid_${scope}`] = aid;
            };

            if (details.tabId && details.tabId > 0) {
                setScoped(`tab_${details.tabId}`);
                if (cleanToken && projectId) sessionData[`project_tab_${details.tabId}`] = projectId;
            }
            if (projectId) setScoped(`proj_${projectId}`);
            if (targetHost) setScoped(targetHost);
            if (initiatorHost && initiatorHost !== targetHost) setScoped(initiatorHost);

            chrome.storage.session.set(sessionData);
        }
    },
    { urls: requestFilterUrls },
    ["requestHeaders"]
);

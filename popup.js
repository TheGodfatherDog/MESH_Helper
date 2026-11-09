// popup.js

(() => {
    console.log('[МЭШ][popup.js] Инициализация всплывающего окна.');

    const extensionToggle = document.getElementById('extensionToggle');
    const darkThemeToggle = document.getElementById('darkThemeToggle');
    const versionText = document.getElementById('versionText');

    const manifest = chrome.runtime.getManifest();
    versionText.textContent = manifest.version_name || `v.${manifest.version}`;

    // Определение текущего активного проекта и учителя во вкладке
    let activeProjectId = null;
    let activeTabId = null;

    const renderTeacher = (result) => {
        const teacherContainer = document.getElementById('activeTeacherContainer');
        const teacherNameSpan = document.getElementById('activeTeacherName');
        const tName = (activeTabId && result[`activeTeacher_tab_${activeTabId}`])
            || (activeProjectId && result[`activeTeacher_${activeProjectId}`])
            || result.activeTeacher;

        if (tName) {
            teacherNameSpan.textContent = tName;
            teacherContainer.style.display = 'block';
        } else {
            teacherContainer.style.display = 'none';
        }
    };

    if (chrome.tabs && chrome.tabs.query) {
        chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
            const projectSpan = document.getElementById('statusProject');
            if (tabs && tabs[0]) {
                activeTabId = tabs[0].id;
                if (tabs[0].url) {
                    try {
                        const url = new URL(tabs[0].url);
                        const project = (typeof findProjectByHost === 'function') ? findProjectByHost(url.hostname) : null;
                        if (project) {
                            activeProjectId = project.id;
                            if (projectSpan) projectSpan.innerHTML = `<span style="background: #e8f5e9; color: #2e7d32; padding: 2px 8px; font-size: 11px; border-radius: 12px; font-weight: 600; display: inline-flex; align-items: center; gap: 4px;">🟢 ${project.name}</span>`;
                        } else if (url.hostname.includes('mos.ru') || url.hostname.includes('mosreg.ru') || url.hostname.includes('edu')) {
                            if (projectSpan) projectSpan.innerHTML = `<span style="background: #e8f5e9; color: #2e7d32; padding: 2px 8px; font-size: 11px; border-radius: 12px; font-weight: 600;">🟢 ${url.hostname}</span>`;
                        }
                    } catch (e) {}
                }
            }
            if (!activeProjectId && projectSpan && !projectSpan.innerHTML) {
                projectSpan.innerHTML = `<span style="background: #f0f0f0; color: #666; padding: 2px 8px; font-size: 11px; border-radius: 12px; font-weight: 600;">🏫 МЭШ / Моя Школа</span>`;
            }

            chrome.storage.local.get(null, (result) => {
                extensionToggle.checked = (result.extensionEnabled !== false);
                darkThemeToggle.checked = (result.darkThemeEnabled === true);
                renderTeacher(result);
            });
        });
    } else {
        chrome.storage.local.get(null, (result) => {
            extensionToggle.checked = (result.extensionEnabled !== false);
            darkThemeToggle.checked = (result.darkThemeEnabled === true);
            renderTeacher(result);
        });
    }

    // Генерация аккуратных пастельных бейджей
    const getBadge = (type, text) => {
        const baseStyle = 'padding: 2px 8px; font-size: 11px; border-radius: 12px; font-weight: 600; display: inline-flex; align-items: center; gap: 4px;';
        if (type === 'green') {
            return `<span style="background: #e8f5e9; color: #2e7d32; ${baseStyle}">🟢 ${text}</span>`;
        }
        if (type === 'red') {
            return `<span style="background: #ffebee; color: #c62828; ${baseStyle}">🔴 ${text}</span>`;
        }
        if (type === 'yellow') {
            return `<span style="background: #fff3e0; color: #e65100; ${baseStyle}">🟡 ${text}</span>`;
        }
        return `<span style="background: #f0f0f0; color: #888; ${baseStyle}">⏳ ${text}</span>`;
    };

    const updateStatusUI = (status) => {
        if (!status) return;

        const internetSpan = document.getElementById('statusInternet');
        const meshSpan = document.getElementById('statusMesh');
        const sessionSpan = document.getElementById('statusSession');

        if (internetSpan) {
            internetSpan.innerHTML = status.internet === 'online' ? getBadge('green', 'Ок') : getBadge('red', 'Отключен');
        }

        if (meshSpan) {
            if (status.mesh === 'online') {
                meshSpan.innerHTML = getBadge('green', 'Работает');
            } else if (status.mesh === 'offline') {
                meshSpan.innerHTML = getBadge('red', 'Сбой');
            } else {
                meshSpan.innerHTML = getBadge('yellow', 'Ожидание');
            }
        }

        if (sessionSpan) {
            if (status.session === 'active') {
                sessionSpan.innerHTML = getBadge('green', 'Ок');
            } else if (status.session === 'expired') {
                sessionSpan.innerHTML = getBadge('yellow', 'Истекла');
            } else {
                sessionSpan.innerHTML = getBadge('yellow', 'Ожидание');
            }
        }
    };

    chrome.storage.session.get(null, (res) => {
        const netStatus = (activeProjectId && res[`msh_network_status_${activeProjectId}`]) || res.msh_network_status;
        if (netStatus) {
            updateStatusUI(netStatus);
        }
    });

    chrome.storage.onChanged.addListener((changes, areaName) => {
        if (areaName === 'local') {
            if (changes.extensionEnabled) extensionToggle.checked = changes.extensionEnabled.newValue !== false;
        }
        if (areaName === 'session' && changes.msh_network_status) {
            updateStatusUI(changes.msh_network_status.newValue);
        }
        if (changes.darkThemeEnabled) darkThemeToggle.checked = changes.darkThemeEnabled.newValue === true;
    });

    extensionToggle.addEventListener('change', (e) => {
        chrome.storage.local.set({ extensionEnabled: e.target.checked });
    });
    darkThemeToggle.addEventListener('change', (e) => {
        chrome.storage.local.set({ darkThemeEnabled: e.target.checked });
    });
})();

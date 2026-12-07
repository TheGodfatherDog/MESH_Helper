// scripts/ktpHelperAPI.js

window.initKtpHelperAPI = function () {
    const Enabled = 0;
    if (!Enabled) return;

    const BTN_ID = 'mesh-ktp-api-start-btn';
    const BAR_ID = 'mesh-ktp-btn-bar';
    const PLANNING_PATH = '/teacher/study-process/planning';
    const LABEL = '⚡ Достроить и пересчитать КТП (API)';
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    const isPlanning = () => location.href.includes(PLANNING_PATH);

    function createModal() {
        document.querySelectorAll('.mshhlpr-ktp-final-modal').forEach(el => el.remove());
        const ov = document.createElement('div');
        ov.className = 'mshhlpr-modal-overlay mshhlpr-ktp-final-modal';
        ov.innerHTML = `
            <div class="mshhlpr-modal-content" style="width:min(680px,94vw);max-height:84vh;display:flex;flex-direction:column;">
                <div class="mshhlpr-modal-header">
                    <span>⚡ КТП (API)</span>
                    <button class="mshhlpr-modal-close">&times;</button>
                </div>
                <div class="mshhlpr-modal-body" style="flex-direction:column;padding:12px 16px;gap:10px;overflow:hidden;">
                    <div id="msh-ktp-st" style="font-size:12.5px;font-weight:600;color:#334155;">⏳ Загрузка планов...</div>
                    <div style="height:5px;background:#e2e8f0;border-radius:999px;overflow:hidden;">
                        <div id="msh-ktp-bar" style="width:0%;height:100%;background:#2563eb;transition:width .2s;"></div>
                    </div>
                    <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;min-height:180px;max-height:46vh;">
                        <div style="border:1px solid #cbd5e1;border-radius:8px;background:#f8fafc;display:flex;flex-direction:column;overflow:hidden;">
                            <div style="padding:6px 10px;background:#e2e8f0;font-size:12px;font-weight:700;">📋 Все (<span id="msh-ktp-lc">0</span>)</div>
                            <div id="msh-ktp-ll" style="flex:1;overflow-y:auto;padding:6px;display:flex;flex-direction:column;gap:4px;"></div>
                        </div>
                        <div style="border:1px solid #bbf7d0;border-radius:8px;background:#f0fdf4;display:flex;flex-direction:column;overflow:hidden;">
                            <div style="padding:6px 10px;background:#dcfce7;font-size:12px;font-weight:700;color:#166534;">✅ Готово (<span id="msh-ktp-rc">0</span>)</div>
                            <div id="msh-ktp-rl" style="flex:1;overflow-y:auto;padding:6px;display:flex;flex-direction:column;gap:4px;"></div>
                        </div>
                    </div>
                </div>
                <div class="mshhlpr-modal-footer" style="justify-content:flex-end;padding:10px 16px;">
                    <button id="msh-ktp-close" class="mshhlpr-universal-toggle-btn" style="cursor:pointer;padding:6px 16px;">
                        <span class="mshhlpr-universal-toggle-text">Закрыть</span>
                    </button>
                </div>
            </div>`;
        document.body.appendChild(ov);
        const close = () => ov.remove();
        ov.querySelector('#msh-ktp-close').onclick = close;
        ov.querySelector('.mshhlpr-modal-close').onclick = close;
        ov.onclick = e => { if (e.target === ov) close(); };

        const ll = ov.querySelector('#msh-ktp-ll'), rl = ov.querySelector('#msh-ktp-rl');
        const lc = ov.querySelector('#msh-ktp-lc'), rc = ov.querySelector('#msh-ktp-rc');
        const st = ov.querySelector('#msh-ktp-st'), bar = ov.querySelector('#msh-ktp-bar');
        const rows = new Map();
        let total = 0, ok = 0, err = 0;

        const sync = () => {
            lc.textContent = ll.children.length;
            rc.textContent = ok;
            bar.style.width = `${total ? Math.round(((ok + err) / total) * 100) : 0}%`;
        };

        return {
            setStatus: t => { st.textContent = t; },
            init: plans => {
                total = plans.length;
                ll.innerHTML = '';
                rows.clear();
                plans.forEach(p => {
                    const row = document.createElement('div');
                    row.style.cssText = 'display:flex;justify-content:space-between;align-items:center;gap:6px;padding:5px 8px;background:#fff;border:1px solid #e2e8f0;border-radius:6px;font-size:12px;';
                    row.innerHTML = `<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600;">${p.name}</span><span class="b" style="flex-shrink:0;font-size:11px;color:#64748b;">⏳</span>`;
                    ll.appendChild(row);
                    rows.set(p.id, row);
                });
                st.textContent = `⚡ Обработка: ${total} кл.`;
                sync();
            },
            badge: (id, text, color = '#2563eb') => {
                const b = rows.get(id)?.querySelector('.b');
                if (b) { b.textContent = text; b.style.color = color; }
            },
            ok: id => {
                ok++;
                const r = rows.get(id);
                if (r) {
                    const b = r.querySelector('.b');
                    if (b) { b.textContent = '✅'; b.style.color = '#15803d'; }
                    r.style.borderColor = '#bbf7d0';
                    rl.appendChild(r);
                }
                sync();
            },
            err: (id, msg) => {
                err++;
                const r = rows.get(id);
                if (r) {
                    const b = r.querySelector('.b');
                    if (b) { b.textContent = `❌ ${msg}`; b.style.color = '#c62828'; }
                    r.style.cssText += 'border-color:#fecaca;background:#fef2f2;';
                }
                sync();
            },
            done: () => {
                st.textContent = err ? `⚠️ Готово: ${ok} из ${total} (ошибок: ${err})` : `🎉 Готово: ${ok} из ${total}`;
            }
        };
    }

    async function apiCall(url, ctx, method = 'GET', subs = ['ppktpw', 'teacherweb', 'journalw']) {
        let status = 0, data = null;
        for (const sub of subs) {
            try {
                const res = await fetch(url, {
                    method,
                    headers: {
                        authorization: `Bearer ${ctx.token}`,
                        ...(ctx.profileId ? { 'profile-id': ctx.profileId } : {}),
                        aid: ctx.aid,
                        'x-mes-subsystem': sub,
                        'x-mes-hostid': '9',
                        'x-mes-roleid': '9',
                        accept: 'application/json',
                        'content-type': 'application/json'
                    }
                });
                status = res.status;
                const txt = await res.text();
                try { data = txt ? JSON.parse(txt) : null; } catch { data = txt || null; }
                if (res.ok) return { ok: true, status, data };
            } catch (e) { data = e?.message || String(e); }
        }
        return { ok: false, status, data };
    }

    async function runApiKtp() {
        const modal = createModal();
        const apiBase = typeof getMeshApiBase === 'function' ? getMeshApiBase() : location.origin;
        const auth = typeof getMeshAuthSession === 'function' ? await getMeshAuthSession() : null;
        let profileId = auth?.profileId || '';
        if (auth?.token && !profileId && typeof getMeshSessionInfo === 'function') {
            profileId = (await getMeshSessionInfo({ apiBase, token: auth.token }))?.profileId || '';
        }
        if (!auth?.token || !profileId) return modal.setStatus('❌ Нет токена или profile-id');

        const aid = typeof resolveMeshAcademicYearId === 'function'
            ? await resolveMeshAcademicYearId(auth.aid, { apiBase, token: auth.token, profileId })
            : String(auth.aid || '14');
        const ctx = { apiBase, token: auth.token, profileId: String(profileId), aid: String(aid || '14') };

        console.log('[МЭШ][ktpHelperAPI][API] Старт:', { profileId: ctx.profileId, aid: ctx.aid, apiBase });

        const prof = await apiCall(`${apiBase}/api/ej/core/teacher/v1/teacher_profiles/${ctx.profileId}?with_assigned_groups=true&with_replacement_groups=true`, ctx, 'GET', ['teacherweb', 'ppktpw']);
        const gIds = [...new Set([...(prof.data?.assigned_group_ids || []), ...(prof.data?.replacement_group_ids || [])].map(Number).filter(Boolean))];
        if (!gIds.length) return modal.setStatus('⚠️ Группы не найдены');

        const plansMap = new Map();
        for (let i = 0; i < gIds.length; i += 50) {
            const res = await apiCall(`${apiBase}/api/ej/plan/teacher/v1/calendar_plans?academic_year_id=${ctx.aid}&group_id=${gIds.slice(i, i + 50).join(',')}`, ctx);
            const list = Array.isArray(res.data) ? res.data : (res.data?.calendar_plans || res.data?.data || []);
            list.forEach(p => { if (p?.id && !p.deleted_at) plansMap.set(Number(p.id), p); });
        }

        const plans = Array.from(plansMap.values()).map(p => ({
            id: p.id,
            groupId: p.group_id,
            name: String(p.group_name || p.group_short_name || `Группа ${p.group_id}`).trim()
        }));

        console.log('[МЭШ][ktpHelperAPI][API] Планы КТП:', { total: plans.length });
        if (!plans.length) return modal.setStatus('⚠️ Планы КТП не найдены');

        modal.init(plans);
        let cursor = 0, successCount = 0;
        const failed = [];

        const processPlan = async (p) => {
            let buildOk = false, recalcOk = false, lastStatus = 0;
            for (let attempt = 1; attempt <= 3; attempt++) {
                if (!buildOk) {
                    modal.badge(p.id, '🔨 Досчет...');
                    const b = await apiCall(`${apiBase}/api/ej/plan/teacher/v1/calendar_plans/${p.id}/finish?ignore_IA=true`, ctx, 'POST', ['ppktpw', 'teacherweb']);
                    buildOk = b.ok;
                    lastStatus = b.status;
                }
                if (buildOk) {
                    modal.badge(p.id, '🔄 Пересчет...', '#7c3aed');
                    const r = await apiCall(`${apiBase}/api/ej/plan/teacher/v1/calendar_plans/${p.id}/recalc?ignore_IA=true`, ctx, 'POST', ['ppktpw', 'teacherweb']);
                    recalcOk = r.ok;
                    lastStatus = r.status;
                }
                if (buildOk && recalcOk) {
                    successCount++;
                    modal.ok(p.id);
                    console.log('[МЭШ][ktpHelperAPI][API] Успех:', { name: p.name, planId: p.id, attempt });
                    return;
                }
                if (attempt < 3) {
                    modal.badge(p.id, '⏳ Повтор 5с...', '#d97706');
                    await sleep(5000);
                }
            }
            failed.push(p.name);
            modal.err(p.id, `HTTP ${lastStatus}`);
            console.log('[МЭШ][ktpHelperAPI][API] Ошибка:', { name: p.name, planId: p.id, buildOk, recalcOk, lastStatus });
        };

        await Promise.all(Array.from({ length: Math.min(6, plans.length) }, async () => {
            while (cursor < plans.length) await processPlan(plans[cursor++]);
        }));

        console.log('[МЭШ][ktpHelperAPI][API] Завершено:', { total: plans.length, successCount, failed });
        modal.done();
    }

    function injectBtn() {
        if (!isPlanning()) return;
        const desc = document.querySelector('div[data-test-id="undefined-subHeaderDescription"], div[data-test-component="undefined-subHeaderDescription"]');
        if (!desc) return;

        let bar = document.getElementById(BAR_ID);
        if (!bar) {
            bar = document.createElement('div');
            bar.id = BAR_ID;
            bar.style.cssText = 'display:flex;flex-wrap:wrap;align-items:center;gap:10px;margin:14px 0 6px;';
            desc.after(bar);
        }
        const oldBtn = document.getElementById('mesh-ktp-start-btn');
        if (oldBtn && oldBtn.parentElement !== bar) {
            oldBtn.style.marginTop = '0px';
            oldBtn.style.marginBottom = '0px';
            bar.prepend(oldBtn);
        }
        if (document.getElementById(BTN_ID)) return;

        const btn = document.createElement('button');
        btn.id = BTN_ID;
        btn.className = 'mshhlpr-universal-toggle-btn mshhlpr-btn-animated';
        btn.style.cssText = 'cursor:pointer!important;display:inline-flex!important;width:fit-content!important;padding:8px 16px!important;background:linear-gradient(135deg,#2563eb,#1d4ed8)!important;border:1px solid #1e40af!important;color:#fff!important;';
        btn.innerHTML = `<span class="mshhlpr-universal-toggle-text" style="font-size:13px!important;white-space:nowrap;color:#fff!important;">${LABEL}</span>`;
        btn.onclick = async e => {
            e.preventDefault();
            const txt = btn.querySelector('.mshhlpr-universal-toggle-text');
            btn.disabled = true;
            btn.style.opacity = '0.7';
            txt.textContent = '⏳ Работаю...';
            try { await runApiKtp(); txt.textContent = '✅ Готово'; }
            catch { txt.textContent = '❌ Ошибка'; }
            setTimeout(() => { btn.disabled = false; btn.style.opacity = '1'; txt.textContent = LABEL; }, 3000);
        };
        bar.appendChild(btn);
    }

    let scheduled = false;
    new MutationObserver(() => {
        if (scheduled) return;
        scheduled = true;
        requestAnimationFrame(() => {
            if (isPlanning()) injectBtn();
            else {
                document.getElementById(BTN_ID)?.remove();
                const bar = document.getElementById(BAR_ID);
                if (bar && !bar.children.length) bar.remove();
            }
            scheduled = false;
        });
    }).observe(document.body, { childList: true, subtree: true });

    if (isPlanning()) injectBtn();
};

import React from 'react';
import { callRpc } from './rpc.js';

function formatTime(msOrIso) {
  if (!msOrIso) return '—';
  const d = new Date(msOrIso);
  return Number.isNaN(d.getTime()) ? String(msOrIso) : d.toLocaleString();
}

export function AccessView({ connection, snapshot, onRefresh, onNotify }) {
  const app = snapshot?.app ?? null;
  const presets = snapshot?.presets?.items ?? [];
  const [brand, setBrand] = React.useState(app?.brand ?? 'feishu');
  const [preset, setPreset] = React.useState('all');
  const [includeSendAsUser, setIncludeSendAsUser] = React.useState(true);
  const [reg, setReg] = React.useState(snapshot?.registration ?? { state: 'idle' });
  const [showManual, setShowManual] = React.useState(false);
  const [manualAppId, setManualAppId] = React.useState(app?.appId ?? '');
  const [manualSecret, setManualSecret] = React.useState('');
  const [confirmClear, setConfirmClear] = React.useState(false);
  const [health, setHealth] = React.useState(null);
  const [busy, setBusy] = React.useState('');

  // User OAuth state
  const [userAuth, setUserAuth] = React.useState(snapshot?.userAuth ?? { authorized: false, login: { state: 'idle' } });
  const [userPreset, setUserPreset] = React.useState('all');
  const [userSendAsUser, setUserSendAsUser] = React.useState(true);
  const [extraScopes, setExtraScopes] = React.useState('');

  React.useEffect(() => {
    if (snapshot?.registration) setReg(snapshot.registration);
    if (snapshot?.userAuth) setUserAuth(snapshot.userAuth);
    if (snapshot?.app?.appId && !manualAppId) setManualAppId(snapshot.app.appId);
    if (snapshot?.app?.brand) setBrand(snapshot.app.brand);
  }, [snapshot]);

  // Poll app QR registration only while pending
  React.useEffect(() => {
    if (reg?.state !== 'pending') return undefined;
    const timer = setInterval(async () => {
      try {
        const res = await callRpc(connection, 'app.register', { action: 'poll' });
        if (res?.registration) setReg(res.registration);
        if (res?.registration?.state === 'succeeded') {
          onNotify('ok', `应用 ${res.registration.appId} 接入成功，已自动连接机器人`);
          onRefresh();
        } else if (res?.registration?.state === 'failed') {
          onNotify('err', `应用接入失败：${res.registration.error || '未知错误'}`);
        }
      } catch {}
    }, 2000);
    return () => clearInterval(timer);
  }, [reg?.state, connection, onNotify, onRefresh]);

  // Poll user OAuth Device Flow only while pending
  React.useEffect(() => {
    if (userAuth?.login?.state !== 'pending') return undefined;
    const timer = setInterval(async () => {
      try {
        const res = await callRpc(connection, 'user.auth', { action: 'poll' });
        if (res?.userAuth) setUserAuth(res.userAuth);
        if (res?.userAuth?.login?.state === 'succeeded') {
          onNotify('ok', `用户身份授权成功：${res.userAuth.user?.name || '已授权'}`);
          onRefresh();
        } else if (['failed', 'denied', 'expired'].includes(res?.userAuth?.login?.state)) {
          onNotify('err', res.userAuth.login.error || '用户授权未完成');
        }
      } catch {}
    }, 2000);
    return () => clearInterval(timer);
  }, [userAuth?.login?.state, connection, onNotify, onRefresh]);

  const runAction = async (key, fn) => {
    setBusy(key);
    try {
      await fn();
    } catch (err) {
      onNotify('err', err?.message || String(err));
    } finally {
      setBusy('');
    }
  };

  const beginAppRegister = (upgradeExisting) => runAction('reg', async () => {
    const res = await callRpc(connection, 'app.register', {
      action: 'begin',
      brand,
      preset,
      includeSendAsUser,
      ...(upgradeExisting && app?.appId ? { appId: app.appId } : {}),
    });
    setReg(res.registration);
  });

  const cancelAppRegister = () => runAction('reg-cancel', async () => {
    const res = await callRpc(connection, 'app.register', { action: 'cancel' });
    setReg(res.registration);
  });

  const saveManualApp = (e) => {
    e.preventDefault();
    runAction('manual', async () => {
      await callRpc(connection, 'app.update', {
        appId: manualAppId.trim(),
        ...(manualSecret.trim() ? { appSecret: manualSecret.trim() } : {}),
        brand,
      });
      setManualSecret('');
      setShowManual(false);
      onNotify('ok', '飞书应用凭证已保存');
      await onRefresh();
    });
  };

  const clearApp = () => runAction('clear', async () => {
    await callRpc(connection, 'app.update', { clear: true });
    setConfirmClear(false);
    setHealth(null);
    onNotify('ok', '已清除应用配置与用户授权');
    await onRefresh();
  });

  const checkHealth = () => runAction('health', async () => {
    const res = await callRpc(connection, 'app.health', { includeSendAsUser });
    setHealth(res);
    onNotify(res.apiOk ? 'ok' : 'err', res.apiOk ? '应用凭证与飞书 OpenAPI 连通正常' : (res.apiError || '应用未配置完整'));
    if (res.apiOk) await onRefresh();
  });

  const beginUserAuth = () => runAction('user-begin', async () => {
    const extras = extraScopes.split(/[\s,]+/).map((s) => s.trim()).filter(Boolean);
    const res = await callRpc(connection, 'user.auth', {
      action: 'begin',
      preset: userPreset,
      includeSendAsUser: userSendAsUser,
      extraScopes: extras,
    });
    setUserAuth(res.userAuth);
  });

  const cancelUserAuth = () => runAction('user-cancel', async () => {
    const res = await callRpc(connection, 'user.auth', { action: 'cancel' });
    setUserAuth(res.userAuth);
  });

  const refreshUserToken = () => runAction('user-refresh', async () => {
    const res = await callRpc(connection, 'user.auth', { action: 'refresh' });
    setUserAuth(res.userAuth);
    onNotify('ok', '用户 Token 已刷新');
  });

  const revokeUserAuth = () => runAction('user-revoke', async () => {
    const res = await callRpc(connection, 'user.auth', { action: 'revoke' });
    setUserAuth(res.userAuth);
    onNotify('ok', '已撤销个人用户授权');
    await onRefresh();
  });

  const launcherUrls = health?.launcherUrls ?? snapshot?.launcherUrls ?? null;

  return (
    <div className="fim-grid-2">
      {/* Card 1: Feishu App Registration & Health */}
      <section className="fim-card">
        <div className="fim-card-head">
          <div>
            <h2>飞书应用接入</h2>
            <div className="fim-muted">
              单一应用承载机器人通道与 21 域 OpenAPI 能力（目录版本 {snapshot?.presets?.catalogVersion || '—'}）
            </div>
          </div>
          <span className="fim-pill" data-tone={app ? 'ok' : 'idle'}>
            <span className="fim-pill-dot" />
            {app ? '已接入' : '未配置'}
          </span>
        </div>

        {app && (
          <dl className="fim-facts">
            <dt>App ID</dt>
            <dd><code>{app.appId}</code></dd>
            <dt>环境</dt>
            <dd>{app.brand === 'lark' ? 'Lark 国际版' : '飞书中国版'}</dd>
            <dt>机器人名称</dt>
            <dd>{app.botName || snapshot?.bot?.botName || '—'}</dd>
            <dt>应用密钥</dt>
            <dd>{snapshot?.hasSecret ? '已加密存入 DSH Credentials' : '缺少密钥，请重新接入或手动填写'}</dd>
          </dl>
        )}

        <div className="fim-stack">
          <div className="fim-grid-2">
            <div className="fim-field">
              <label>开放平台环境</label>
              <select className="fim-select" value={brand} onChange={(e) => setBrand(e.target.value)}>
                <option value="feishu">飞书中国 (open.feishu.cn)</option>
                <option value="lark">Lark 国际 (open.larksuite.com)</option>
              </select>
            </div>
            <div className="fim-field">
              <label>权限预设档位</label>
              <select className="fim-select" value={preset} onChange={(e) => setPreset(e.target.value)}>
                {presets.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}（租户 {p.tenantScopes} / 用户 {includeSendAsUser ? p.userScopes : p.userScopesWithoutSendAsUser}）
                  </option>
                ))}
              </select>
            </div>
          </div>

          <label className="fim-check">
            <input
              type="checkbox"
              checked={includeSendAsUser}
              onChange={(e) => setIncludeSendAsUser(e.target.checked)}
            />
            <span>包含以个人身份发消息权限 <code>im:message.send_as_user</code></span>
          </label>

          <div className="fim-row">
            <button
              type="button"
              className="fim-btn fim-btn-primary"
              disabled={busy === 'reg'}
              onClick={() => beginAppRegister(false)}
            >
              {busy === 'reg' ? '生成二维码中…' : (app ? '扫码创建新应用' : '扫码一键创建应用')}
            </button>
            {app && (
              <button
                type="button"
                className="fim-btn"
                disabled={busy === 'reg'}
                onClick={() => beginAppRegister(true)}
              >
                扫码升级当前应用权限
              </button>
            )}
            <button
              type="button"
              className="fim-btn"
              onClick={() => setShowManual((v) => !v)}
            >
              {showManual ? '收起手动配置' : '手动填写凭证'}
            </button>
          </div>
        </div>

        {reg?.state === 'pending' && (
          <div className="fim-qr-box">
            <strong>请使用飞书扫码确认创建/开通权限</strong>
            {reg.qrDataUrl && <img src={reg.qrDataUrl} alt="飞书应用扫码接入二维码" />}
            <div className="fim-muted">
              状态：{reg.statusHint || 'waiting_scan'}
              {reg.addonsSummary ? ` · 租户权限 ${reg.addonsSummary.tenantScopes} · 用户权限 ${reg.addonsSummary.userScopes}` : ''}
            </div>
            <div className="fim-row">
              {reg.qrUrl && (
                <a className="fim-btn fim-btn-sm" href={reg.qrUrl} target="_blank" rel="noreferrer">
                  浏览器打开授权页
                </a>
              )}
              <button type="button" className="fim-btn fim-btn-sm" onClick={cancelAppRegister}>
                取消扫码
              </button>
            </div>
          </div>
        )}

        {showManual && (
          <form className="fim-stack" onSubmit={saveManualApp}>
            <div className="fim-divider" />
            <div className="fim-field">
              <label>App ID</label>
              <input
                className="fim-input"
                placeholder="cli_xxxxxxxxxxxxxxxx"
                value={manualAppId}
                onChange={(e) => setManualAppId(e.target.value)}
                required
              />
            </div>
            <div className="fim-field">
              <label>App Secret（留空表示保留当前密钥）</label>
              <input
                className="fim-input"
                type="password"
                placeholder="输入应用 App Secret"
                value={manualSecret}
                onChange={(e) => setManualSecret(e.target.value)}
              />
            </div>
            <div className="fim-row">
              <button type="submit" className="fim-btn fim-btn-primary" disabled={busy === 'manual'}>
                {busy === 'manual' ? '保存中…' : '保存凭证并连接'}
              </button>
            </div>
          </form>
        )}

        {app && (
          <>
            <div className="fim-divider" />
            <div className="fim-row">
              <button
                type="button"
                className="fim-btn"
                disabled={busy === 'health'}
                onClick={checkHealth}
              >
                {busy === 'health' ? '检查中…' : '健康检查'}
              </button>
              {launcherUrls?.all && (
                <a className="fim-btn" href={launcherUrls.all} target="_blank" rel="noreferrer">
                  一键开通全量权限
                </a>
              )}
              {launcherUrls?.core && (
                <a className="fim-btn" href={launcherUrls.core} target="_blank" rel="noreferrer">
                  一键开通核心权限
                </a>
              )}
              {!confirmClear ? (
                <button
                  type="button"
                  className="fim-btn fim-btn-danger"
                  onClick={() => setConfirmClear(true)}
                >
                  解绑应用
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    className="fim-btn fim-btn-danger"
                    disabled={busy === 'clear'}
                    onClick={clearApp}
                  >
                    确认清除应用与用户凭证
                  </button>
                  <button type="button" className="fim-btn" onClick={() => setConfirmClear(false)}>
                    取消
                  </button>
                </>
              )}
            </div>
            {health && (
              <div className="fim-alert" data-tone={health.apiOk ? 'ok' : 'err'}>
                <span>
                  {health.apiOk
                    ? `API 连通正常（Bot: ${health.botInfo?.app_name || app.botName || app.appId}）`
                    : `API 检查失败：${health.apiError || '请检查凭证或网络'}`}
                </span>
              </div>
            )}
          </>
        )}
      </section>

      {/* Card 2: Same-App User Identity OAuth v3 */}
      <section className="fim-card">
        <div className="fim-card-head">
          <div>
            <h2>个人用户身份授权</h2>
            <div className="fim-muted">
              复用同一应用的 OAuth v3 Device Flow，供搜索消息、读写云文档、管理日历任务等用户视角调用
            </div>
          </div>
          <span className="fim-pill" data-tone={userAuth?.authorized ? 'ok' : 'idle'}>
            <span className="fim-pill-dot" />
            {userAuth?.authorized ? '已授权' : '未授权'}
          </span>
        </div>

        {userAuth?.authorized ? (
          <dl className="fim-facts">
            <dt>当前用户</dt>
            <dd>{userAuth.user?.name || '—'} {userAuth.user?.email ? `(${userAuth.user.email})` : ''}</dd>
            <dt>Open ID</dt>
            <dd><code>{userAuth.user?.openId || '—'}</code></dd>
            <dt>已授权限</dt>
            <dd>{userAuth.grantedScopeCount ?? 0} 项（含 offline_access 自动保活）</dd>
            <dt>授权时间</dt>
            <dd>{formatTime(userAuth.authorizedAt)}</dd>
            <dt>Access 过期</dt>
            <dd>{formatTime(userAuth.accessTokenExpiresAt)}</dd>
            <dt>Refresh 过期</dt>
            <dd>{formatTime(userAuth.refreshTokenExpiresAt)}</dd>
          </dl>
        ) : (
          <div className="fim-muted">
            {app ? '尚未完成个人身份授权。工具遇到需用户身份的调用时会引导至此扫码授权。' : '请先在左侧完成飞书应用接入。'}
          </div>
        )}

        <div className="fim-stack">
          <div className="fim-field">
            <label>授权权限集</label>
            <select
              className="fim-select"
              value={userPreset}
              onChange={(e) => setUserPreset(e.target.value)}
              disabled={!app}
            >
              {presets.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}（{userSendAsUser ? p.userScopes : p.userScopesWithoutSendAsUser} 项用户权限）
                </option>
              ))}
            </select>
          </div>

          <label className="fim-check">
            <input
              type="checkbox"
              checked={userSendAsUser}
              onChange={(e) => setUserSendAsUser(e.target.checked)}
              disabled={!app}
            />
            <span>请求 <code>im:message.send_as_user</code>（允许以个人身份发送消息）</span>
          </label>

          <div className="fim-field">
            <label>额外增量权限（可选，逗号或空格分隔）</label>
            <input
              className="fim-input"
              placeholder="例如: calendar:calendar:readonly task:task:read"
              value={extraScopes}
              onChange={(e) => setExtraScopes(e.target.value)}
              disabled={!app}
            />
          </div>

          <div className="fim-row">
            <button
              type="button"
              className="fim-btn fim-btn-primary"
              disabled={!app || busy === 'user-begin'}
              onClick={beginUserAuth}
            >
              {busy === 'user-begin' ? '发起授权中…' : (userAuth?.authorized ? '重新扫码 / 增量补签' : '扫码授权个人身份')}
            </button>
            {userAuth?.authorized && (
              <>
                <button
                  type="button"
                  className="fim-btn"
                  disabled={busy === 'user-refresh'}
                  onClick={refreshUserToken}
                >
                  {busy === 'user-refresh' ? '刷新中…' : '刷新 Token'}
                </button>
                <button
                  type="button"
                  className="fim-btn fim-btn-danger"
                  disabled={busy === 'user-revoke'}
                  onClick={revokeUserAuth}
                >
                  撤销授权
                </button>
              </>
            )}
          </div>
        </div>

        {userAuth?.login?.state === 'pending' && (
          <div className="fim-qr-box">
            <strong>请使用飞书扫码完成个人身份授权</strong>
            {userAuth.login.qrDataUrl && <img src={userAuth.login.qrDataUrl} alt="用户身份授权二维码" />}
            {userAuth.login.userCode && (
              <div className="fim-muted">确认码：<code>{userAuth.login.userCode}</code></div>
            )}
            <div className="fim-row">
              {userAuth.login.qrUrl && (
                <a className="fim-btn fim-btn-sm" href={userAuth.login.qrUrl} target="_blank" rel="noreferrer">
                  浏览器打开授权页
                </a>
              )}
              <button type="button" className="fim-btn fim-btn-sm" onClick={cancelUserAuth}>
                取消
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}

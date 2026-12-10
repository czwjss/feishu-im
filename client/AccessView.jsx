import React from 'react';
import { callRpc } from './rpc.js';
import { CopyButton, Icon, Segmented, Select, StatusChip, Switch, Tip } from './ui.jsx';

function shortTime(v) {
  if (!v) return '—';
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return String(v);
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

const BRAND_OPTIONS = [
  { value: 'feishu', label: '飞书中国' },
  { value: 'lark', label: 'Lark 国际' },
];

export function AccessView({ connection, snapshot, onRefresh, onPatchSnapshot, onNotify }) {
  const app = snapshot?.app ?? null;
  const admin = snapshot?.admin ?? { adminOpenId: '', resolvedAdminOpenId: '', source: 'none' };
  const presets = snapshot?.presets?.items ?? [];
  const adminSourceLabel = admin.source === 'user_auth'
    ? '自动 · 来自个人授权'
    : (admin.source === 'manual' ? '手动指定' : '未设置 · 私聊已拦截');

  const [brand, setBrand] = React.useState(app?.brand ?? 'feishu');
  const [preset, setPreset] = React.useState('quick');
  const [includeSendAsUser, setIncludeSendAsUser] = React.useState(true);
  const [reg, setReg] = React.useState(snapshot?.registration ?? { state: 'idle' });
  const [showDenseQr, setShowDenseQr] = React.useState(false);
  const [showAppAdvanced, setShowAppAdvanced] = React.useState(false);
  const [showManual, setShowManual] = React.useState(false);
  const [manualAppId, setManualAppId] = React.useState(app?.appId ?? '');
  const [manualSecret, setManualSecret] = React.useState('');
  const [confirmClear, setConfirmClear] = React.useState(false);
  const [health, setHealth] = React.useState(null);

  const [userAuth, setUserAuth] = React.useState(snapshot?.userAuth ?? { authorized: false, login: { state: 'idle' } });
  const [userSendAsUser, setUserSendAsUser] = React.useState(true);
  const [extraScopes, setExtraScopes] = React.useState('');
  const [showUserAdvanced, setShowUserAdvanced] = React.useState(false);

  const [busyKeys, setBusyKeys] = React.useState(() => new Set());
  const isBusy = (key) => busyKeys.has(key);

  const prevAppBrandRef = React.useRef(snapshot?.app?.brand);
  const prevAppIdRef = React.useRef(snapshot?.app?.appId);
  const prevRegRef = React.useRef(snapshot?.registration);
  const prevUserAuthRef = React.useRef(snapshot?.userAuth);

  React.useEffect(() => {
    const nextBrand = snapshot?.app?.brand;
    if (nextBrand !== prevAppBrandRef.current) {
      prevAppBrandRef.current = nextBrand;
      if (nextBrand) setBrand(nextBrand);
    }
    const nextAppId = snapshot?.app?.appId;
    if (nextAppId !== prevAppIdRef.current) {
      prevAppIdRef.current = nextAppId;
      setManualAppId(nextAppId ?? '');
    }
    if (snapshot?.registration && snapshot.registration !== prevRegRef.current) {
      prevRegRef.current = snapshot.registration;
      setReg((cur) => (cur?.state === 'pending' ? cur : snapshot.registration));
    }
    if (snapshot?.userAuth && snapshot.userAuth !== prevUserAuthRef.current) {
      prevUserAuthRef.current = snapshot.userAuth;
      setUserAuth((cur) => (cur?.login?.state === 'pending' ? cur : snapshot.userAuth));
    }
  }, [snapshot]);

  React.useEffect(() => {
    if (reg?.state !== 'pending') return undefined;
    let cancelled = false;
    let timer = null;
    const poll = async () => {
      let keepPolling = true;
      try {
        const res = await callRpc(connection, 'app.register', { action: 'poll' });
        if (cancelled) return;
        if (res?.registration) setReg(res.registration);
        if (res?.registration?.state === 'succeeded') {
          keepPolling = false;
          onNotify('ok', `应用 ${res.registration.appId} 已接入`);
          onRefresh();
        } else if (res?.registration?.state === 'failed') {
          keepPolling = false;
          onNotify('err', res.registration.error || '扫码接入失败');
        } else if (res?.registration && res.registration.state !== 'pending') {
          keepPolling = false;
        }
      } catch {}
      if (!cancelled && keepPolling) {
        timer = setTimeout(poll, 2000);
      }
    };
    timer = setTimeout(poll, 2000);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [reg?.state, connection, onNotify, onRefresh]);

  React.useEffect(() => {
    if (userAuth?.login?.state !== 'pending') return undefined;
    let cancelled = false;
    let timer = null;
    const poll = async () => {
      let keepPolling = true;
      try {
        const res = await callRpc(connection, 'user.auth', { action: 'poll' });
        if (cancelled) return;
        if (res?.userAuth) setUserAuth(res.userAuth);
        if (res?.userAuth?.login?.state === 'succeeded') {
          keepPolling = false;
          onNotify('ok', `已授权：${res.userAuth.user?.name || '用户身份'}`);
          onRefresh();
        } else if (['failed', 'denied', 'expired'].includes(res?.userAuth?.login?.state)) {
          keepPolling = false;
          onNotify('err', res.userAuth.login.error || '授权未完成');
        } else if (res?.userAuth?.login && res.userAuth.login.state !== 'pending') {
          keepPolling = false;
        }
      } catch {}
      if (!cancelled && keepPolling) {
        timer = setTimeout(poll, 2000);
      }
    };
    timer = setTimeout(poll, 2000);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [userAuth?.login?.state, connection, onNotify, onRefresh]);

  const run = async (key, fn) => {
    setBusyKeys((prev) => {
      const next = new Set(prev);
      next.add(key);
      return next;
    });
    try {
      await fn();
    } catch (err) {
      onNotify('err', err?.message || String(err));
    } finally {
      setBusyKeys((prev) => {
        if (!prev.has(key)) return prev;
        const next = new Set(prev);
        next.delete(key);
        return next;
      });
    }
  };

  const launcherUrls = health?.launcherUrls ?? snapshot?.launcherUrls ?? null;
  const activeLauncherUrl = includeSendAsUser
    ? (snapshot?.launcherUrls?.all ?? launcherUrls?.all ?? null)
    : (launcherUrls?.allWithoutSendAsUser ?? launcherUrls?.all ?? null);
  const quickPresetMeta = presets.find((p) => p.id === 'quick') ?? null;
  const allPresetMeta = presets.find((p) => p.id === 'all') ?? null;
  const activePresetTip = preset === 'quick'
    ? (quickPresetMeta?.desc || '飞书平台默认模板（短二维码），忽略 send_as_user 开关；接入后可一键补开最小租户 + 全量 21 域个人身份权限')
    : (allPresetMeta
      ? `最小租户 ${allPresetMeta.tenantScopes} 项 · 用户 ${includeSendAsUser ? allPresetMeta.userScopes : allPresetMeta.userScopesWithoutSendAsUser} 项 · 事件 ${allPresetMeta.events} 项 · 回调 ${allPresetMeta.callbacks ?? 1} 项`
      : '');

  const appPresetOptions = React.useMemo(() => [
    { value: 'quick', label: '扫码速配（推荐）', meta: '平台模板' },
    {
      value: 'all',
      label: '全量 21 域',
      meta: allPresetMeta
        ? `${allPresetMeta.tenantScopes} 最小租户 / ${includeSendAsUser ? allPresetMeta.userScopes : allPresetMeta.userScopesWithoutSendAsUser} 用户`
        : undefined,
    },
  ], [allPresetMeta, includeSendAsUser]);

  const manualCredentialsButton = (
    <button
      type="button"
      className="fim-btn fim-btn-ghost fim-btn-sm"
      aria-expanded={showManual}
      onClick={() => setShowManual((v) => !v)}
    >
      <Icon name="key" size={13} />
      <span>手动凭证</span>
    </button>
  );

  return (
    <div className="fim-grid-2">
      {/* Card 1: App & Bot Identity */}
      <section className="fim-card">
        <div className="fim-card-head">
          <h2 className="fim-card-title">
            <span className="fim-icon-badge"><Icon name="bot" size={15} /></span>
            <span>飞书应用</span>
            <Tip align="left" text={`单一飞书应用：机器人仅申领 9 项最小租户权限（1 事件 im.message.receive_v1 · 1 回调 card.action.trigger）承担单管理员遥控通道；业务全 21 域 OpenAPI 走个人身份授权（目录 ${snapshot?.presets?.catalogVersion || 'v1'}）`} />
          </h2>
          <StatusChip
            tone={app ? 'ok' : 'idle'}
            pulse={Boolean(app && snapshot?.bot?.state === 'connected')}
            align="right"
            tip={app ? (snapshot?.hasSecret ? '凭证已加密存入 DSH Credentials' : '缺少 App Secret') : '扫码一键创建或手动填写凭证'}
          >
            {app ? '已接入' : '未配置'}
          </StatusChip>
        </div>

        {app && (
          <div className="fim-kv">
            <div className="fim-kv-item">
              <span className="fim-kv-label">机器人</span>
              <span className="fim-kv-val">{app.botName || snapshot?.bot?.botName || '—'}</span>
            </div>
            <div className="fim-kv-item">
              <span className="fim-kv-label">环境</span>
              <span className="fim-kv-val">{app.brand === 'lark' ? 'Lark 国际' : '飞书中国'}</span>
            </div>
            <div className="fim-kv-item" style={{ gridColumn: '1 / -1' }}>
              <span className="fim-kv-label">App ID</span>
              <span className="fim-kv-val">
                <code>{app.appId}</code>
                <CopyButton text={app.appId} title="复制 App ID" />
              </span>
            </div>
            <div className="fim-kv-item" style={{ gridColumn: '1 / -1' }}>
              <span className="fim-kv-label">遥控管理员</span>
              <span className="fim-kv-val">
                {admin.resolvedAdminOpenId ? (
                  <>
                    <code>{admin.resolvedAdminOpenId}</code>
                    <CopyButton text={admin.resolvedAdminOpenId} title="复制管理员 Open ID" />
                  </>
                ) : null}
                <span
                  className="fim-chip fim-chip-sm"
                  data-tone={admin.source === 'user_auth' ? 'ok' : (admin.source === 'manual' ? 'brand' : 'warn')}
                >
                  {adminSourceLabel}
                </span>
              </span>
            </div>
          </div>
        )}

        <div className="fim-row">
          <button
            type="button"
            className="fim-btn fim-btn-primary"
            disabled={isBusy('reg')}
            onClick={() => run('reg', async () => {
              const res = await callRpc(connection, 'app.register', {
                action: 'begin',
                brand,
                preset,
                includeSendAsUser,
                ...(app?.appId ? { appId: app.appId } : {}),
              });
              setReg(res.registration);
            })}
          >
            <Icon name="qr" size={14} />
            <span>{isBusy('reg') ? '生成中…' : (app ? '扫码升级权限' : '扫码一键接入')}</span>
          </button>

          {app && activeLauncherUrl && (
            <a className="fim-btn fim-btn-soft" href={activeLauncherUrl} target="_blank" rel="noreferrer">
              <Icon name="external" size={13.5} />
              <span>一键开通权限</span>
            </a>
          )}

          {app && (
            <button
              type="button"
              className="fim-btn"
              disabled={isBusy('health')}
              onClick={() => run('health', async () => {
                const res = await callRpc(connection, 'app.health', { includeSendAsUser });
                setHealth(res);
                onNotify(res.apiOk ? 'ok' : 'err', res.apiOk ? '应用连通正常' : (res.apiError || '检查失败'));
                if (res.apiOk) await onRefresh();
              })}
            >
              <Icon name="activity" size={13.5} />
              <span>{isBusy('health') ? '检测中…' : '连通检测'}</span>
            </button>
          )}

          <button
            type="button"
            className="fim-btn fim-btn-ghost fim-btn-sm"
            onClick={() => setShowAppAdvanced((v) => {
              if (v) {
                setShowManual(false);
                setConfirmClear(false);
              }
              return !v;
            })}
          >
            <Icon name="sliders" size={13} />
            <span>{showAppAdvanced ? '收起选项' : '权限与环境'}</span>
          </button>

          {!app && manualCredentialsButton}
        </div>

        {reg?.state === 'pending' && (
          <div className="fim-qr">
            {reg.qrDataUrl && (!reg.qrTooDense || showDenseQr) && (
              <img src={reg.qrDataUrl} alt="应用扫码二维码" />
            )}
            <div className="fim-stack" style={{ gap: 8 }}>
              <strong style={{ fontSize: 13.5 }}>{reg.qrTooDense ? '在浏览器打开确认页' : '飞书扫码确认'}</strong>
              <span className="fim-muted">
                {reg.qrTooDense
                  ? '全量权限链接较长，直接点击网页打开更快'
                  : (reg.addonsSummary?.mode === 'quick'
                    ? '飞书平台默认模板 · 接入后可一键补开最小租户 + 全量 21 域用户权限'
                    : `${reg.addonsSummary?.tenantScopes ?? 0} 最小租户 / ${reg.addonsSummary?.userScopes ?? 0} 用户`)}
              </span>
              <div className="fim-row">
                {reg.qrUrl && (
                  <a
                    className={`fim-btn fim-btn-sm ${reg.qrTooDense ? 'fim-btn-primary' : ''}`}
                    href={reg.qrUrl}
                    target="_blank"
                    rel="noreferrer"
                  >
                    <Icon name="external" size={13} />
                    <span>网页打开</span>
                  </a>
                )}
                {reg.qrTooDense && (
                  <button
                    type="button"
                    className="fim-btn fim-btn-sm fim-btn-ghost"
                    onClick={() => setShowDenseQr((v) => !v)}
                  >
                    {showDenseQr ? '隐藏二维码' : '显示二维码'}
                  </button>
                )}
                <button
                  type="button"
                  className="fim-btn fim-btn-sm fim-btn-ghost"
                  onClick={() => run('reg-cancel', async () => {
                    const res = await callRpc(connection, 'app.register', { action: 'cancel' });
                    setReg(res.registration);
                    setShowDenseQr(false);
                  })}
                >
                  取消
                </button>
              </div>
            </div>
          </div>
        )}

        {showAppAdvanced && (
          <div className="fim-drawer">
            <div className="fim-grid-2">
              <div className="fim-field">
                <span className="fim-label">开放平台</span>
                <Segmented value={brand} options={BRAND_OPTIONS} onChange={setBrand} ariaLabel="开放平台" />
              </div>
              <div className="fim-field">
                <span className="fim-label">
                  权限档位
                  {activePresetTip && <Tip text={activePresetTip} />}
                </span>
                <Select
                  value={preset}
                  options={appPresetOptions}
                  onChange={setPreset}
                  ariaLabel="权限档位"
                />
              </div>
            </div>

            <div className="fim-between">
              <Switch
                checked={includeSendAsUser}
                onChange={setIncludeSendAsUser}
                label={(
                  <span>
                    包含 <code>im:message.send_as_user</code>
                    {preset === 'quick' && (
                      <span className="fim-muted" style={{ marginLeft: 6, fontSize: 11.5 }}>
                        速配使用平台模板，此开关仅在「全量 21 域」生效
                      </span>
                    )}
                  </span>
                )}
                tip="允许以个人身份对外发消息；若企业限制该权限审核可关闭（同步切换一键开通链接）"
              />
            </div>

            {app && (
              <>
                <div className="fim-divider" />
                <div className="fim-row">
                  {activeLauncherUrl && (
                    <a className="fim-btn fim-btn-sm" href={activeLauncherUrl} target="_blank" rel="noreferrer">
                      <Icon name="external" size={12.5} />
                      <span>全量 21 域</span>
                    </a>
                  )}
                  {manualCredentialsButton}
                  {!confirmClear ? (
                    <button type="button" className="fim-btn fim-btn-sm fim-btn-danger" onClick={() => setConfirmClear(true)}>
                      <Icon name="trash" size={12.5} />
                      <span>解绑应用</span>
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="fim-btn fim-btn-sm fim-btn-danger"
                        disabled={isBusy('clear')}
                        onClick={() => run('clear', async () => {
                          const res = await callRpc(connection, 'app.update', { clear: true });
                          setConfirmClear(false);
                          setHealth(null);
                          setReg({ state: 'idle' });
                          if (res?.userAuth) {
                            prevUserAuthRef.current = res.userAuth;
                            setUserAuth(res.userAuth);
                          }
                          onNotify('ok', '已清除应用配置');
                          await onRefresh();
                        })}
                      >
                        确认解绑
                      </button>
                      <button type="button" className="fim-btn fim-btn-sm fim-btn-ghost" onClick={() => setConfirmClear(false)}>
                        取消
                      </button>
                    </>
                  )}
                </div>
              </>
            )}
          </div>
        )}

        {showManual && (!app || showAppAdvanced) && (
          <form
            className="fim-drawer"
            onSubmit={(e) => {
              e.preventDefault();
              run('manual', async () => {
                await callRpc(connection, 'app.update', {
                  appId: manualAppId.trim(),
                  ...(manualSecret.trim() ? { appSecret: manualSecret.trim() } : {}),
                  brand,
                });
                setManualSecret('');
                setShowManual(false);
                onNotify('ok', '凭证已保存');
                await onRefresh();
              });
            }}
          >
            <div className="fim-field">
              <span className="fim-label">App ID</span>
              <input className="fim-input" placeholder="cli_..." value={manualAppId} onChange={(e) => setManualAppId(e.target.value)} required />
            </div>
            <div className="fim-field">
              <span className="fim-label">App Secret <Tip text="留空则保留当前已存密钥" /></span>
              <input className="fim-input" type="password" placeholder="输入 App Secret" value={manualSecret} onChange={(e) => setManualSecret(e.target.value)} />
            </div>
            <div className="fim-row">
              <button type="submit" className="fim-btn fim-btn-primary fim-btn-sm" disabled={isBusy('manual')}>
                <Icon name="save" size={13} />
                <span>保存并连接</span>
              </button>
              <button type="button" className="fim-btn fim-btn-ghost fim-btn-sm" onClick={() => setShowManual(false)}>取消</button>
            </div>
          </form>
        )}
      </section>

      {/* Card 2: Same-App User Identity */}
      <section className="fim-card">
        <div className="fim-card-head">
          <h2 className="fim-card-title">
            <span className="fim-icon-badge" data-tone="ok"><Icon name="user" size={15} /></span>
            <span>个人身份</span>
            <Tip align="left" text="复用同一应用 OAuth v3；feishu_contact 和 feishu_docs 仅支持个人身份（user），feishu_im 和 feishu_api 默认 user、允许显式 bot；完成授权后将自动成为「遥控通道」唯一管理员，并供分身轮询与自动保活刷新使用" />
          </h2>
          <StatusChip
            tone={userAuth?.authorized ? 'ok' : 'idle'}
            align="right"
            tip={userAuth?.authorized ? `已授 ${userAuth.grantedScopeCount ?? 0} 项权限` : '未完成个人扫码授权'}
          >
            {userAuth?.authorized ? '已授权' : '未授权'}
          </StatusChip>
        </div>

        {userAuth?.authorized ? (
          <div className="fim-kv">
            <div className="fim-kv-item">
              <span className="fim-kv-label">账号</span>
              <span className="fim-kv-val">{userAuth.user?.name || '—'}</span>
            </div>
            <div className="fim-kv-item">
              <span className="fim-kv-label">已授权限</span>
              <span className="fim-kv-val">{userAuth.grantedScopeCount ?? 0} 项</span>
            </div>
            <div className="fim-kv-item">
              <span className="fim-kv-label">Access 有效期</span>
              <span className="fim-kv-val">{shortTime(userAuth.accessTokenExpiresAt)}</span>
            </div>
            <div className="fim-kv-item">
              <span className="fim-kv-label">Refresh 有效期</span>
              <span className="fim-kv-val">{shortTime(userAuth.refreshTokenExpiresAt)}</span>
            </div>
          </div>
        ) : (
          <div className="fim-kv">
            <div className="fim-kv-item" style={{ gridColumn: '1 / -1' }}>
              <span className="fim-kv-label">状态</span>
              <span className="fim-kv-val">{app ? '待扫码授权' : '请先接入左侧飞书应用'}</span>
            </div>
          </div>
        )}

        <div className="fim-row">
          <button
            type="button"
            className="fim-btn fim-btn-primary"
            disabled={!app || isBusy('user-begin')}
            onClick={() => run('user-begin', async () => {
              const extras = extraScopes.split(/[\s,]+/).map((s) => s.trim()).filter(Boolean);
              const res = await callRpc(connection, 'user.auth', {
                action: 'begin',
                preset: 'all',
                includeSendAsUser: userSendAsUser,
                extraScopes: extras,
              });
              setUserAuth(res.userAuth);
            })}
          >
            <Icon name="qr" size={14} />
            <span>{isBusy('user-begin') ? '发起中…' : (userAuth?.authorized ? '补签 / 重新授权' : '扫码授权')}</span>
          </button>

          {userAuth?.authorized && (
            <>
              <button
                type="button"
                className="fim-btn"
                disabled={isBusy('user-refresh')}
                onClick={() => run('user-refresh', async () => {
                  const res = await callRpc(connection, 'user.auth', { action: 'refresh' });
                  prevUserAuthRef.current = res.userAuth;
                  setUserAuth(res.userAuth);
                  onPatchSnapshot?.({
                    userAuth: res.userAuth,
                    ...(res?.admin ? { admin: res.admin } : {}),
                  });
                  onNotify('ok', 'Token 已刷新');
                })}
              >
                <Icon name="refresh" size={13.5} className={isBusy('user-refresh') ? 'fim-spin' : ''} />
                <span>刷新</span>
              </button>
              <button
                type="button"
                className="fim-btn fim-btn-danger"
                disabled={isBusy('user-revoke')}
                onClick={() => run('user-revoke', async () => {
                  const res = await callRpc(connection, 'user.auth', { action: 'revoke' });
                  setUserAuth(res.userAuth);
                  onNotify('ok', '已撤销授权');
                  await onRefresh();
                })}
              >
                撤销
              </button>
            </>
          )}

          <button
            type="button"
            className="fim-btn fim-btn-ghost fim-btn-sm"
            disabled={!app}
            onClick={() => setShowUserAdvanced((v) => !v)}
          >
            <Icon name="shield" size={13} />
            <span>{showUserAdvanced ? '收起选项' : '权限范围'}</span>
          </button>
        </div>

        {userAuth?.login?.state === 'pending' && (
          <div className="fim-qr">
            {userAuth.login.qrDataUrl && <img src={userAuth.login.qrDataUrl} alt="用户授权二维码" />}
            <div className="fim-stack" style={{ gap: 8 }}>
              <strong style={{ fontSize: 13.5 }}>{userAuth.login.qrDataUrl ? '飞书扫码授权' : '在浏览器完成授权'}</strong>
              {userAuth.login.qrDataUrl && userAuth.login.qrNeedsUserCode && (
                <span className="fim-muted">扫码后输入下方确认码。</span>
              )}
              {userAuth.login.userCode && <span className="fim-muted">确认码：<code>{userAuth.login.userCode}</code></span>}
              <div className="fim-row">
                {userAuth.login.qrUrl && (
                  <a className="fim-btn fim-btn-sm" href={userAuth.login.qrUrl} target="_blank" rel="noreferrer">
                    <Icon name="external" size={13} />
                    <span>网页打开</span>
                  </a>
                )}
                <button
                  type="button"
                  className="fim-btn fim-btn-sm fim-btn-ghost"
                  onClick={() => run('user-cancel', async () => {
                    const res = await callRpc(connection, 'user.auth', { action: 'cancel' });
                    setUserAuth(res.userAuth);
                  })}
                >
                  取消
                </button>
              </div>
            </div>
          </div>
        )}

        {showUserAdvanced && (
          <div className="fim-drawer">
            <span className="fim-muted" style={{ fontSize: 12 }}>
              授权范围固定为全量 21 域个人权限
              {allPresetMeta
                ? `（共 ${userSendAsUser ? allPresetMeta.userScopes : allPresetMeta.userScopesWithoutSendAsUser} 项，缺失时可下方补签）`
                : '（缺失时可下方补签）'}
            </span>
            <Switch
              checked={userSendAsUser}
              onChange={setUserSendAsUser}
              label={<span>请求 <code>im:message.send_as_user</code></span>}
              tip="允许分身或工具以你的身份发送消息"
            />
            <div className="fim-field">
              <span className="fim-label">增量权限 <Tip text="空格或逗号分隔，会在全量 21 域（all）基础上附加额外 scope 一并授权" /></span>
              <input
                className="fim-input"
                placeholder="calendar:calendar:readonly"
                value={extraScopes}
                onChange={(e) => setExtraScopes(e.target.value)}
              />
            </div>
          </div>
        )}
      </section>
    </div>
  );
}

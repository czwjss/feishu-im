import React from 'react';
import { callRpc } from './rpc.js';
import { Icon, Select, Tip } from './ui.jsx';

const NEW_TEMPLATE = (name = 'feishu-custom-skill') => `---
name: ${name}
description: 一句话说明该技能解决什么任务
---

## 规则
- 在这里编写执行步骤或回复模板。
`;

export function SkillsView({ connection, snapshot, onRefresh, onNotify }) {
  const skillData = snapshot?.skills ?? { bundled: [], custom: [], customDir: '~/.dsh/feishu-skills' };
  const app = snapshot?.app ?? null;
  const knownChats = React.useMemo(() => {
    const map = new Map();
    for (const b of snapshot?.bindings ?? []) {
      map.set(b.chatId, { chatId: b.chatId, title: b.title || b.chatId, chatType: b.chatType });
    }
    for (const c of snapshot?.avatar?.chats ?? []) {
      if (!map.has(c.chatId)) map.set(c.chatId, { chatId: c.chatId, title: c.title || c.chatId, chatType: c.chatType });
    }
    return [...map.values()];
  }, [snapshot?.bindings, snapshot?.avatar?.chats]);
  const boundSkills = app?.boundSkills ?? { default: [], chats: {} };

  const [selected, setSelected] = React.useState(null);
  const [skillName, setSkillName] = React.useState('');
  const [content, setContent] = React.useState('');
  const [loadedSource, setLoadedSource] = React.useState('');
  const [confirmDelete, setConfirmDelete] = React.useState(false);

  // Per-scope priority binding selector: 'default' or a specific chatId
  const [bindScope, setBindScope] = React.useState('default');
  const [scopeSkills, setScopeSkills] = React.useState(boundSkills.default ?? []);
  const [bindDirty, setBindDirty] = React.useState(false);
  const [busy, setBusy] = React.useState('');

  React.useEffect(() => {
    const next = bindScope === 'default'
      ? (boundSkills.default ?? [])
      : (boundSkills.chats?.[bindScope] ?? []);
    setScopeSkills(next);
    setBindDirty(false);
  }, [bindScope, app?.boundSkills]);

  const allSkillNames = React.useMemo(() => {
    const set = new Set([
      ...(skillData.bundled ?? []).map((s) => s.name),
      ...(skillData.custom ?? []).map((s) => s.name),
    ]);
    return [...set].sort();
  }, [skillData.bundled, skillData.custom]);

  const scopeOptions = React.useMemo(() => [
    { value: 'default', label: '全部飞书会话（全局）' },
    ...knownChats.map((b) => ({
      value: b.chatId,
      label: b.title || b.chatId,
      meta: b.chatType === 'p2p' ? '私聊' : '群聊',
    })),
  ], [knownChats]);

  const run = async (key, fn) => {
    setBusy(key);
    try { await fn(); } catch (err) { onNotify('err', err?.message || String(err)); } finally { setBusy(''); }
  };

  const openSkill = (name, prefer) => run('read', async () => {
    const res = await callRpc(connection, 'skill.manage', { action: 'read', name, prefer });
    setSelected({ name, source: res.skill.source, isNew: false });
    setSkillName(res.skill.name);
    setContent(res.skill.content);
    setLoadedSource(res.skill.source);
    setConfirmDelete(false);
  });

  const startNew = () => {
    setSelected({ name: '', source: 'custom', isNew: true });
    setSkillName('feishu-custom-workflow');
    setContent(NEW_TEMPLATE('feishu-custom-workflow'));
    setLoadedSource('new');
    setConfirmDelete(false);
  };

  const toggleScopeSkill = (name) => {
    setScopeSkills((prev) => (prev.includes(name) ? prev.filter((x) => x !== name) : [...prev, name]));
    setBindDirty(true);
  };

  const saveScopeBindings = () => run('bind', async () => {
    const payload = bindScope === 'default'
      ? { action: 'bind', defaultSkills: scopeSkills }
      : { action: 'bind', chatId: bindScope, chatSkills: scopeSkills };
    await callRpc(connection, 'skill.manage', payload);
    setBindDirty(false);
    onNotify('ok', '优先技能已更新');
    await onRefresh();
  });

  return (
    <div className="fim-workbench">
      {/* Left Rail: Skill Lists + Scope Priority Binding */}
      <div className="fim-stack" style={{ gap: 14 }}>
        <section className="fim-card" style={{ padding: 14, gap: 10 }}>
          <div className="fim-between">
            <span className="fim-section-label">
              <Icon name="sparkles" size={12.5} />
              <span>内置技能</span>
              <span className="fim-chip fim-chip-sm">{(skillData.bundled ?? []).length}</span>
              <Tip align="left" text="随插件注册到 ctx.skills；同名自定义技能会自动覆盖内置版本" />
            </span>
          </div>
          <div className="fim-stack" style={{ gap: 3 }}>
            {(skillData.bundled ?? []).map((s) => (
              <Tip key={s.name} text={s.description} align="left">
                <button
                  type="button"
                  className="fim-skill-item"
                  aria-current={selected?.name === s.name && loadedSource === 'bundled'}
                  onClick={() => openSkill(s.name, 'bundled')}
                >
                  <span className="fim-skill-name">{s.name}</span>
                  {s.overridden && <span className="fim-chip fim-chip-sm" data-tone="brand">已覆盖</span>}
                </button>
              </Tip>
            ))}
          </div>

          <div className="fim-divider" />

          <div className="fim-between">
            <span className="fim-section-label">
              <Icon name="code" size={12.5} />
              <span>自定义</span>
              <Tip align="left" text={`保存目录：${skillData.customDir}，修改后自动热重载`} />
            </span>
            <button type="button" className="fim-btn fim-btn-primary fim-btn-sm" onClick={startNew}>
              <Icon name="plus" size={12.5} />
              <span>新建</span>
            </button>
          </div>
          {(skillData.custom ?? []).length === 0 ? (
            <div className="fim-muted" style={{ padding: '4px 6px' }}>暂无自定义技能</div>
          ) : (
            <div className="fim-stack" style={{ gap: 3 }}>
              {(skillData.custom ?? []).map((s) => (
                <Tip key={s.name} text={s.description} align="left">
                  <button
                    type="button"
                    className="fim-skill-item"
                    aria-current={selected?.name === s.name && loadedSource === 'custom'}
                    onClick={() => openSkill(s.name, 'custom')}
                  >
                    <span className="fim-skill-name">{s.name}</span>
                  </button>
                </Tip>
              ))}
            </div>
          )}
        </section>

        {/* Priority Skill Binding (Global or Per-Chat) */}
        <section className="fim-card" style={{ padding: 14, gap: 10 }}>
          <div className="fim-between">
            <span className="fim-section-label">
              <Icon name="sliders" size={12.5} />
              <span>优先技能</span>
              <Tip align="left" text="提示 Agent 在对应飞书会话里优先加载选中的技能；支持全局默认或按单群单独配置" />
            </span>
          </div>

          <Select
            size="sm"
            value={bindScope}
            options={scopeOptions}
            onChange={setBindScope}
            disabled={!app}
            ariaLabel="绑定范围"
          />

          <div className="fim-row" style={{ gap: 6 }}>
            {allSkillNames.map((name) => {
              const active = scopeSkills.includes(name);
              return (
                <button
                  key={name}
                  type="button"
                  className="fim-tag"
                  data-active={active}
                  disabled={!app}
                  onClick={() => toggleScopeSkill(name)}
                >
                  {active && <Icon name="check" size={11.5} />}
                  <span>{name}</span>
                </button>
              );
            })}
          </div>

          {bindDirty && (
            <button
              type="button"
              className="fim-btn fim-btn-primary fim-btn-sm"
              disabled={!app || busy === 'bind'}
              onClick={saveScopeBindings}
            >
              <Icon name="save" size={12.5} />
              <span>{busy === 'bind' ? '保存中…' : '保存绑定'}</span>
            </button>
          )}
        </section>
      </div>

      {/* Right Pane: Skill Editor */}
      <section className="fim-card">
        {!selected ? (
          <div className="fim-empty" style={{ minHeight: 380 }}>
            <span className="fim-empty-icon"><Icon name="sparkles" size={18} /></span>
            <span>选择左侧技能查看源码、派生覆盖，或新建自定义技能</span>
            <button type="button" className="fim-btn fim-btn-primary fim-btn-sm" onClick={startNew}>
              <Icon name="plus" size={12.5} />
              <span>新建技能</span>
            </button>
          </div>
        ) : (
          <form
            className="fim-stack"
            style={{ gap: 12 }}
            onSubmit={(e) => {
              e.preventDefault();
              const clean = skillName.trim();
              if (!clean) return;
              run('save', async () => {
                await callRpc(connection, 'skill.manage', { action: 'save', name: clean, content });
                setSelected({ name: clean, source: 'custom', isNew: false });
                setLoadedSource('custom');
                onNotify('ok', `${clean} 已保存并热重载`);
                await onRefresh();
              });
            }}
          >
            <div className="fim-between">
              <div className="fim-row" style={{ flex: 1, minWidth: 0 }}>
                <input
                  className="fim-input"
                  style={{ maxWidth: 260, fontWeight: 600 }}
                  value={skillName}
                  readOnly={!selected.isNew}
                  onChange={(e) => setSkillName(e.target.value)}
                  pattern="[a-z0-9]+(-[a-z0-9]+)*"
                  placeholder="kebab-case-name"
                  required
                />
                <span className="fim-chip" data-tone={loadedSource === 'custom' ? 'brand' : 'idle'}>
                  {loadedSource === 'new' ? '新建' : (loadedSource === 'bundled' ? '内置原文' : '自定义')}
                </span>
              </div>

              <div className="fim-row">
                {loadedSource === 'custom' && !selected.isNew && (
                  !confirmDelete ? (
                    <button type="button" className="fim-btn fim-btn-sm fim-btn-danger" onClick={() => setConfirmDelete(true)}>
                      <Icon name="trash" size={12.5} />
                      <span>删除</span>
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="fim-btn fim-btn-sm fim-btn-danger"
                        disabled={busy === 'delete'}
                        onClick={() => run('delete', async () => {
                          await callRpc(connection, 'skill.manage', { action: 'delete', name: selected.name });
                          setConfirmDelete(false);
                          setSelected(null);
                          setSkillName('');
                          setContent('');
                          onNotify('ok', `已删除 ${selected.name}`);
                          await onRefresh();
                        })}
                      >
                        确认删除
                      </button>
                      <button type="button" className="fim-btn fim-btn-sm fim-btn-ghost" onClick={() => setConfirmDelete(false)}>取消</button>
                    </>
                  )
                )}
                <button type="submit" className="fim-btn fim-btn-sm fim-btn-primary" disabled={busy === 'save'}>
                  <Icon name="save" size={12.5} />
                  <span>{busy === 'save' ? '保存中…' : (loadedSource === 'bundled' ? '派生覆盖' : '保存')}</span>
                </button>
              </div>
            </div>

            <textarea
              className="fim-editor"
              value={content}
              onChange={(e) => setContent(e.target.value)}
              spellCheck={false}
              required
            />
          </form>
        )}
      </section>
    </div>
  );
}

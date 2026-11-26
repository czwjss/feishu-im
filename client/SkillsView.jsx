import React from 'react';
import { callRpc } from './rpc.js';

const NEW_SKILL_TEMPLATE = (name = 'my-feishu-skill') => `---
name: ${name}
description: 一句话说明该技能解决什么飞书任务
when-to-use: 描述何时触发此技能
---

## 流程
1. 调用对应 feishu_* 工具读取数据。
2. 整理结果并以简洁格式输出。
`;

export function SkillsView({ connection, snapshot, onRefresh, onNotify }) {
  const skillData = snapshot?.skills ?? { bundled: [], custom: [], customDir: '~/.dsh/feishu-skills' };
  const app = snapshot?.app ?? null;
  const boundDefault = app?.boundSkills?.default ?? [];

  const [selected, setSelected] = React.useState(null); // { name, source, isNew }
  const [skillName, setSkillName] = React.useState('');
  const [content, setContent] = React.useState('');
  const [loadedSource, setLoadedSource] = React.useState('');
  const [defaultSkills, setDefaultSkills] = React.useState(boundDefault);
  const [confirmDelete, setConfirmDelete] = React.useState(false);
  const [busy, setBusy] = React.useState('');

  React.useEffect(() => {
    setDefaultSkills(app?.boundSkills?.default ?? []);
  }, [app?.boundSkills?.default]);

  const allSkillNames = React.useMemo(() => {
    const names = new Set([
      ...(skillData.bundled ?? []).map((s) => s.name),
      ...(skillData.custom ?? []).map((s) => s.name),
    ]);
    return [...names].sort();
  }, [skillData.bundled, skillData.custom]);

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

  const openSkill = (name, prefer) => runAction('read', async () => {
    const res = await callRpc(connection, 'skill.manage', { action: 'read', name, prefer });
    setSelected({ name, source: res.skill.source, isNew: false });
    setSkillName(res.skill.name);
    setContent(res.skill.content);
    setLoadedSource(res.skill.source);
    setConfirmDelete(false);
  });

  const startCreate = () => {
    setSelected({ name: '', source: 'custom', isNew: true });
    setSkillName('feishu-custom-workflow');
    setContent(NEW_SKILL_TEMPLATE('feishu-custom-workflow'));
    setLoadedSource('new');
    setConfirmDelete(false);
  };

  const saveSkill = (e) => {
    e.preventDefault();
    const cleanName = skillName.trim();
    if (!cleanName) return;
    runAction('save', async () => {
      await callRpc(connection, 'skill.manage', {
        action: 'save',
        name: cleanName,
        content,
      });
      setSelected({ name: cleanName, source: 'custom', isNew: false });
      setLoadedSource('custom');
      onNotify('ok', `技能 ${cleanName} 已保存到自定义目录并热重载`);
      await onRefresh();
    });
  };

  const deleteSkill = () => runAction('delete', async () => {
    const target = selected?.name;
    if (!target) return;
    await callRpc(connection, 'skill.manage', { action: 'delete', name: target });
    setConfirmDelete(false);
    setSelected(null);
    setSkillName('');
    setContent('');
    onNotify('ok', `已删除自定义技能 ${target}`);
    await onRefresh();
  });

  const toggleDefaultSkill = (name) => {
    setDefaultSkills((prev) => (
      prev.includes(name) ? prev.filter((x) => x !== name) : [...prev, name]
    ));
  };

  const saveDefaultBindings = () => runAction('bind', async () => {
    await callRpc(connection, 'skill.manage', {
      action: 'bind',
      defaultSkills,
    });
    onNotify('ok', '默认绑定技能已保存');
    await onRefresh();
  });

  return (
    <div className="fim-skills-grid">
      {/* Left column: Skill Lists + Default Bindings */}
      <div className="fim-stack">
        <section className="fim-card">
          <div className="fim-card-head">
            <div>
              <h2>内置技能</h2>
              <div className="fim-muted">插件随附，同名自定义技能可覆盖</div>
            </div>
          </div>
          <div className="fim-stack">
            {(skillData.bundled ?? []).map((s) => (
              <button
                key={s.name}
                type="button"
                className="fim-list-item"
                aria-current={selected?.name === s.name && loadedSource === 'bundled'}
                onClick={() => openSkill(s.name, 'bundled')}
              >
                <div className="fim-row" style={{ justifyContent: 'space-between' }}>
                  <strong>{s.name}</strong>
                  {s.overridden && <span className="fim-badge">已被自定义覆盖</span>}
                </div>
                <div className="fim-muted">{s.description}</div>
              </button>
            ))}
          </div>
        </section>

        <section className="fim-card">
          <div className="fim-card-head">
            <div>
              <h2>自定义技能</h2>
              <div className="fim-muted"><code>{skillData.customDir}</code></div>
            </div>
            <button type="button" className="fim-btn fim-btn-primary fim-btn-sm" onClick={startCreate}>
              新建技能
            </button>
          </div>
          {(skillData.custom ?? []).length === 0 ? (
            <div className="fim-muted">暂无自定义技能。可点击“新建技能”或从内置技能派生覆盖。</div>
          ) : (
            <div className="fim-stack">
              {(skillData.custom ?? []).map((s) => (
                <button
                  key={s.name}
                  type="button"
                  className="fim-list-item"
                  aria-current={selected?.name === s.name && loadedSource === 'custom'}
                  onClick={() => openSkill(s.name, 'custom')}
                >
                  <strong>{s.name}</strong>
                  <div className="fim-muted">{s.description}</div>
                </button>
              ))}
            </div>
          )}
        </section>

        <section className="fim-card">
          <div className="fim-card-head">
            <div>
              <h2>会话默认优先技能</h2>
              <div className="fim-muted">飞书会话自动提示优先加载这些技能</div>
            </div>
          </div>
          <div className="fim-stack">
            {allSkillNames.map((name) => (
              <label key={name} className="fim-check">
                <input
                  type="checkbox"
                  checked={defaultSkills.includes(name)}
                  disabled={!app}
                  onChange={() => toggleDefaultSkill(name)}
                />
                <span><code>{name}</code></span>
              </label>
            ))}
          </div>
          <div className="fim-row">
            <button
              type="button"
              className="fim-btn fim-btn-sm fim-btn-primary"
              disabled={!app || busy === 'bind'}
              onClick={saveDefaultBindings}
            >
              {busy === 'bind' ? '保存中…' : '保存默认绑定'}
            </button>
          </div>
        </section>
      </div>

      {/* Right column: Editor */}
      <section className="fim-card">
        <div className="fim-card-head">
          <div>
            <h2>
              {!selected
                ? '技能编辑器'
                : (selected.isNew ? '新建自定义技能' : `${selected.name}（${loadedSource === 'bundled' ? '内置原文' : '自定义版本'}）`)}
            </h2>
            <div className="fim-muted">
              编辑并保存后会写入自定义技能目录，DSH 的 <code>ctx.skills</code> 将立即热重载。
            </div>
          </div>
        </div>

        {!selected ? (
          <div className="fim-muted" style={{ padding: '24px 0' }}>
            从左侧选择一个内置或自定义技能查看与编辑，或点击“新建技能”。
          </div>
        ) : (
          <form className="fim-stack" onSubmit={saveSkill}>
            <div className="fim-field">
              <label>技能标识（kebab-case，如 feishu-weekly-report）</label>
              <input
                className="fim-input"
                value={skillName}
                readOnly={!selected.isNew}
                onChange={(e) => setSkillName(e.target.value)}
                pattern="[a-z0-9]+(-[a-z0-9]+)*"
                required
              />
            </div>

            <div className="fim-field">
              <label>SKILL.md 内容</label>
              <textarea
                className="fim-editor"
                value={content}
                onChange={(e) => setContent(e.target.value)}
                required
              />
            </div>

            <div className="fim-row">
              <button
                type="submit"
                className="fim-btn fim-btn-primary"
                disabled={busy === 'save'}
              >
                {busy === 'save'
                  ? '保存中…'
                  : (loadedSource === 'bundled' ? '派生并保存为自定义覆盖' : '保存到自定义目录')}
              </button>

              {loadedSource === 'custom' && !selected.isNew && (
                !confirmDelete ? (
                  <button
                    type="button"
                    className="fim-btn fim-btn-danger"
                    onClick={() => setConfirmDelete(true)}
                  >
                    删除自定义版本
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      className="fim-btn fim-btn-danger"
                      disabled={busy === 'delete'}
                      onClick={deleteSkill}
                    >
                      确认删除
                    </button>
                    <button type="button" className="fim-btn" onClick={() => setConfirmDelete(false)}>
                      取消
                    </button>
                  </>
                )
              )}
            </div>
          </form>
        )}
      </section>
    </div>
  );
}

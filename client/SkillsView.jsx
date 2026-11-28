import React from 'react';
import { callRpc } from './rpc.js';
import { Icon, Tip, buildAllSkillNames } from './ui.jsx';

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
  const boundSkills = app?.boundSkills ?? { default: [], chats: {} };

  const [selected, setSelected] = React.useState(null);
  const [skillName, setSkillName] = React.useState('');
  const [files, setFiles] = React.useState({});
  const [savedFiles, setSavedFiles] = React.useState({});
  const [activeFile, setActiveFile] = React.useState('SKILL.md');
  const [newFilePath, setNewFilePath] = React.useState('');
  const [fileToDelete, setFileToDelete] = React.useState(null);
  const editableFile = files[activeFile] !== null;
  const content = files[activeFile] ?? '';
  const [loadedSource, setLoadedSource] = React.useState('');
  const [confirmDelete, setConfirmDelete] = React.useState(false);

  // Global default priority skills (per-chat skills live directly on each chat row)
  const [defaultSkills, setDefaultSkills] = React.useState(boundSkills.default ?? []);
  const [avatarDefaultSkills, setAvatarDefaultSkills] = React.useState(boundSkills.avatarDefault ?? boundSkills.default ?? []);
  const [bindDirty, setBindDirty] = React.useState(false);
  const [busy, setBusy] = React.useState('');

  React.useEffect(() => {
    if (bindDirty) return;
    setDefaultSkills(boundSkills.default ?? []);
    setAvatarDefaultSkills(boundSkills.avatarDefault ?? boundSkills.default ?? []);
  }, [app?.boundSkills, bindDirty]);

  const dirtyFiles = React.useMemo(
    () => Object.keys(files).filter((f) => files[f] !== null && files[f] !== savedFiles[f]),
    [files, savedFiles],
  );

  const defaultSelectableSkills = React.useMemo(
    () => buildAllSkillNames(skillData).filter((s) => s !== 'feishu-avatar'),
    [skillData],
  );

  const run = async (key, fn) => {
    setBusy(key);
    try { await fn(); } catch (err) { onNotify('err', err?.message || String(err)); } finally { setBusy(''); }
  };

  const loadSkill = async (name, prefer, file = 'SKILL.md') => {
    const { skill } = await callRpc(connection, 'skill.manage', { action: 'read', name, prefer });
    const nextFiles = Object.fromEntries([
      ['SKILL.md', skill.content],
      ...(skill.files ?? skill.references ?? []).map(({ file, content }) => [file, content]),
    ]);
    setNewFilePath('');
    setFileToDelete(null);
    setSelected({ name, source: skill.source, isNew: false });
    setSkillName(skill.name);
    setFiles(nextFiles);
    setSavedFiles(nextFiles);
    setActiveFile(Object.hasOwn(nextFiles, file) ? file : 'SKILL.md');
    setLoadedSource(skill.source);
    setConfirmDelete(false);
  };

  const openSkill = (name, prefer) => run('read', () => loadSkill(name, prefer));

  const startNew = () => {
    const initial = { 'SKILL.md': NEW_TEMPLATE('feishu-custom-workflow') };
    setSelected({ name: '', source: 'custom', isNew: true });
    setSkillName('feishu-custom-workflow');
    setNewFilePath('');
    setFileToDelete(null);
    setFiles(initial);
    setSavedFiles({});
    setActiveFile('SKILL.md');
    setLoadedSource('new');
    setConfirmDelete(false);
  };

  const toggleDefaultSkill = (setSkills, name) => {
    setSkills((prev) => (prev.includes(name) ? prev.filter((x) => x !== name) : [...prev, name]));
    setBindDirty(true);
  };

  const saveDefaultBindings = () => run('bind', async () => {
    await callRpc(connection, 'skill.manage', { action: 'bind', defaultSkills, avatarDefaultSkills });
    setBindDirty(false);
    onNotify('ok', '全局优先技能已更新');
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

        {/* Global Default Priority Skills */}
        <section className="fim-card" style={{ padding: 14, gap: 10 }}>
          <div className="fim-between">
            <span className="fim-section-label">
              <Icon name="sliders" size={12.5} />
              <span>全局默认技能</span>
              <Tip align="left" text="分别为机器人和分身提示优先技能；分身始终优先使用 feishu-avatar" />
            </span>
          </div>

          {[
            { label: '机器人', skills: defaultSkills, setSkills: setDefaultSkills },
            { label: '个人分身', skills: avatarDefaultSkills, setSkills: setAvatarDefaultSkills },
          ].map(({ label, skills, setSkills }) => (
            <div key={label} className="fim-field">
              <span className="fim-label">{label}</span>
              <div className="fim-row" style={{ gap: 6 }}>
                {defaultSelectableSkills.map((name) => {
                  const active = skills.includes(name);
                  return (
                    <button
                      key={name}
                      type="button"
                      className="fim-tag"
                      data-active={active}
                      aria-pressed={active}
                      disabled={!app || busy === 'bind'}
                      onClick={() => toggleDefaultSkill(setSkills, name)}
                    >
                      {active && <Icon name="check" size={11.5} />}
                      <span>{name}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}

          {bindDirty && (
            <button
              type="button"
              className="fim-btn fim-btn-primary fim-btn-sm"
              disabled={!app || busy === 'bind'}
              onClick={saveDefaultBindings}
            >
              <Icon name="save" size={12.5} />
              <span>{busy === 'bind' ? '保存中…' : '保存默认技能'}</span>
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
                if (loadedSource === 'bundled') {
                  await callRpc(connection, 'skill.manage', { action: 'save', name: clean, derive: true });
                  await loadSkill(clean, 'custom', activeFile);
                  onNotify('ok', `${clean} 已派生为自定义技能`);
                } else {
                  const targets = selected.isNew
                    ? ['SKILL.md', ...dirtyFiles.filter((f) => f !== 'SKILL.md')]
                    : (dirtyFiles.length > 0 ? dirtyFiles : (editableFile ? [activeFile] : []));
                  for (const file of targets) {
                    await callRpc(connection, 'skill.manage', { action: 'save', name: clean, file, content: files[file] });
                  }
                  if (selected.isNew) {
                    await loadSkill(clean, 'custom', activeFile);
                  } else {
                    setSavedFiles((prev) => {
                      const next = { ...prev };
                      for (const file of targets) next[file] = files[file];
                      return next;
                    });
                  }
                  onNotify('ok', targets.length > 1 ? `已保存 ${targets.length} 个文件并热重载` : `${targets[0] ?? activeFile} 已保存并热重载`);
                }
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
                      <span>删除技能</span>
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
                          setFiles({});
                          setSavedFiles({});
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
                <button type="submit" className="fim-btn fim-btn-sm fim-btn-primary" disabled={Boolean(busy) || (!editableFile && loadedSource !== 'bundled')}>
                  <Icon name="save" size={12.5} />
                  <span>{busy === 'save' ? '保存中…' : (loadedSource === 'bundled' ? '派生覆盖' : '保存')}</span>
                </button>
              </div>
            </div>

            <div className="fim-field">
              <span className="fim-label">技能文件</span>
              <div className="fim-row">
                {Object.keys(files).map((file) => {
                  const isDirty = loadedSource !== 'bundled' && files[file] !== null && files[file] !== savedFiles[file];
                  return (
                    <button
                      key={file}
                      type="button"
                      className={`fim-btn fim-btn-sm ${file === activeFile ? 'fim-btn-soft' : 'fim-btn-ghost'}`}
                      aria-pressed={file === activeFile}
                      disabled={Boolean(busy)}
                      onClick={() => { setFileToDelete(null); setActiveFile(file); }}
                    >
                      <span>{file}{isDirty ? ' •' : ''}</span>
                    </button>
                  );
                })}
              </div>
            </div>
            {loadedSource !== 'bundled' && (
              <div className="fim-row">
                <input
                  className="fim-input"
                  style={{ flex: '1 1 210px' }}
                  aria-label="新文件相对路径"
                  placeholder="例如 references/faq.md 或 examples/demo.txt"
                  value={newFilePath}
                  onChange={(e) => setNewFilePath(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault(); }}
                  disabled={Boolean(busy)}
                />
                <button
                  type="button"
                  className="fim-btn fim-btn-sm"
                  disabled={!newFilePath.trim() || Boolean(busy)}
                  onClick={() => run('create-file', async () => {
                    const file = newFilePath.trim();
                    const name = skillName.trim();
                    if (selected.isNew) {
                      await callRpc(connection, 'skill.manage', {
                        action: 'save', name, content: files['SKILL.md'],
                      });
                      await loadSkill(name, 'custom');
                      await onRefresh();
                    }
                    await callRpc(connection, 'skill.manage', {
                      action: 'save', name, file, content: '', create: true,
                    });
                    setFiles((prev) => ({ ...prev, [file]: '' }));
                    setSavedFiles((prev) => ({ ...prev, [file]: '' }));
                    setActiveFile(file);
                    setFileToDelete(null);
                    setNewFilePath('');
                    onNotify('ok', `${file} 已创建`);
                  })}
                >
                  <Icon name="plus" size={12.5} />
                  <span>新建文件</span>
                </button>
              </div>
            )}
            {loadedSource === 'custom' && activeFile !== 'SKILL.md' && (
              <div className="fim-row">
                {fileToDelete === activeFile ? (
                  <>
                    <button
                      type="button"
                      className="fim-btn fim-btn-sm fim-btn-danger"
                      disabled={Boolean(busy)}
                      onClick={() => run('delete-file', async () => {
                        await callRpc(connection, 'skill.manage', {
                          action: 'delete_file', name: skillName, file: activeFile,
                        });
                        setFiles((prev) => Object.fromEntries(Object.entries(prev).filter(([file]) => file !== activeFile)));
                        setSavedFiles((prev) => Object.fromEntries(Object.entries(prev).filter(([file]) => file !== activeFile)));
                        setActiveFile('SKILL.md');
                        setFileToDelete(null);
                        onNotify('ok', `${activeFile} 已删除`);
                      })}
                    >
                      确认删除 {activeFile}
                    </button>
                    <button type="button" className="fim-btn fim-btn-sm fim-btn-ghost" onClick={() => setFileToDelete(null)}>取消</button>
                  </>
                ) : (
                  <button type="button" className="fim-btn fim-btn-sm fim-btn-danger" disabled={Boolean(busy)} onClick={() => setFileToDelete(activeFile)}>
                    <Icon name="trash" size={12.5} />
                    <span>删除当前文件</span>
                  </button>
                )}
              </div>
            )}
            {editableFile ? (
              <textarea
                className="fim-editor"
                value={content}
                onChange={(e) => setFiles((prev) => ({ ...prev, [activeFile]: e.target.value }))}
                readOnly={loadedSource === 'bundled' || busy === 'save'}
                spellCheck={false}
                required={activeFile === 'SKILL.md'}
              />
            ) : (
              <span className="fim-muted">此文件为二进制、非 UTF-8 文本或超过 1 MB，可在本地编辑。</span>
            )}
          </form>
        )}
      </section>
    </div>
  );
}

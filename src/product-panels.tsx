import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { GraphicState } from './shared/state.js';
import type { RuntimeStatus } from './use-remote-state.js';
import { validateDraftForTemplate } from './shared/draft-validation.mjs';

export type ProductView = 'prepare' | 'templates' | 'library' | 'help';
export function ProductDialog({ title, children, onClose, onHide, hidden, dismissible = true }: { title: string; children: ReactNode; onClose: () => void; onHide?: () => void; hidden?: boolean; dismissible?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const modal = ref.current!;
    modal.showModal();
    ref.current?.querySelector<HTMLElement>('button:not([data-emergency]), input, a')?.focus();
    const key = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape' && dismissible) { event.preventDefault(); onClose(); }
      if (event.key !== 'Tab') return;
      const elements = Array.from(ref.current?.querySelectorAll<HTMLElement>('button:not(:disabled), a, input, select, textarea') || []);
      const first = elements[0], last = elements.at(-1);
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    };
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('keydown', key); modal.close(); };
  }, []);
  return <dialog className="dialog-backdrop" aria-label={title} ref={ref} onCancel={event => { event.preventDefault(); if (dismissible) onClose(); }}><div className="product-dialog"><div className="dialog-heading"><h2>{title}</h2>{dismissible && <button className="quiet-button dialog-close" aria-label="关闭对话框" onClick={onClose}>×</button>}</div>{children}{onHide && <div className="dialog-safety"><span>需要立即下屏？</span><button data-emergency className="dialog-emergency" onClick={onHide}>{hidden ? '画面已隐藏' : '隐藏画面'}</button></div>}</div></dialog>;
}

export function PreparationPanel({ state, connected, outputUrl, navigate, saveGuide, addTeam, children, initialStep, prepareMatch }: {
  state: GraphicState; connected: boolean; outputUrl: string; navigate: (view: ProductView) => void;
  saveGuide: (patch: object) => Promise<void>; addTeam: (name: string) => Promise<void>; children: ReactNode; initialStep?: number; prepareMatch: () => void;
}) {
  const [name, setName] = useState('');
  const [message, setMessage] = useState('');
  const [copied, setCopied] = useState(false);
  const [savingTeam, setSavingTeam] = useState(false);
  const scheduleReady = validateDraftForTemplate(state.draft, 'today').valid;
  const matchReady = validateDraftForTemplate(state.draft, 'matchup').valid;
  const steps = [state.library.teams.length >= 2, scheduleReady, copied || Boolean(state.onboarding.pictureConfirmedAt), Boolean(state.onboarding.pictureConfirmedAt), Boolean(state.onboarding.audioConfirmedAt)];
  const [activeStep, setActiveStep] = useState(() => initialStep ?? (state.library.teams.length < 2 ? 1 : !scheduleReady ? 2 : state.onboarding.pictureConfirmedAt ? 5 : 3));
  const stepHeading = useRef<HTMLHeadingElement>(null);
  const nextStep = (step: number) => { setActiveStep(step); };
  useEffect(() => { stepHeading.current?.focus({ preventScroll: true }); }, [activeStep]);
  const labels = ['录入战队', '填写赛程', '接入 OBS', '检查画面', '检查声音'];
  const descriptions = ['先有名字，Logo 稍后补', '选择双方、时间和赛制', '复制地址，设置来源尺寸', '用真实比赛内容上屏', '可选，用短录制检查'];
  return <main className="product-page preparation-page">
    <div className="page-heading"><div><span className="page-kicker">开播准备</span><h2>从一场比赛开始</h2><p>按顺序完成准备。每一步都有结果，上屏由你决定。</p></div><button className="quiet-button" disabled={!connected} onClick={() => { void saveGuide({ skipped: true }); navigate('templates'); }}>跳过引导，进入直播台 →</button></div>
    <div className="preparation-layout"><aside className="setup-sidebar" aria-label="准备进度"><ol className="setup-progress">{labels.map((label, i) => <li key={label} className={`${steps[i] ? 'complete' : ''} ${activeStep === i + 1 ? 'current' : ''}`}><button aria-current={activeStep === i + 1 ? 'step' : undefined} onClick={() => nextStep(i + 1)}><b aria-hidden="true">{steps[i] ? '✓' : `0${i + 1}`}</b><span><strong>{label}{i === 4 && <small>可选</small>}</strong><small>{steps[i] ? '已完成' : descriptions[i]}</small></span></button></li>)}</ol><p className="setup-sidebar-note">资料、OBS、画面检查。<br />第一次准备好，之后直接用直播台。</p></aside>
    <div className="setup-workspace"><div className="step-heading"><span className="page-kicker">步骤 {activeStep} / 5</span><h3 ref={stepHeading} tabIndex={-1}>{labels[activeStep - 1]}</h3></div>
    <section className="setup-card" id="setup-step-1" hidden={activeStep !== 1}><p>先添加两支战队的名称。Logo 可以之后在资料库补充。</p><div className="inline-fields"><label>新战队名称<input disabled={savingTeam} value={name} placeholder="例如：CSPL 战队 A" onChange={(e) => setName(e.target.value)} /></label><button disabled={!connected || !name.trim() || savingTeam} onClick={async () => { setSavingTeam(true); try { await addTeam(name); setName(''); setMessage('战队名称已保存，可以继续添加另一支。'); } catch (error) { setMessage(String(error)); } finally { setSavingTeam(false); } }}>{savingTeam ? '正在保存战队…' : '保存战队名称'}</button></div><div className="prepared-team-list">{state.library.teams.map((team) => <span key={team.id}>{team.name}<small>已入库</small></span>)}</div><p role="status">{message || `已有 ${state.library.teams.length} 支战队。`}</p><div className="step-actions"><button className="primary" disabled={!steps[0]} onClick={() => nextStep(2)}>下一步：填写赛程 →</button><button className="quiet-button" onClick={() => navigate('library')}>管理战队与地图</button></div></section>
    <section className="setup-card" id="setup-step-2" hidden={activeStep !== 2}><p>填写双方、时间和赛制。日常换场时，也可以从这里“设为本场”。</p>{children}<div className="step-actions"><button className="primary" disabled={!steps[1]} onClick={() => nextStep(3)}>下一步：接入 OBS →</button><button className="quiet-button" onClick={() => nextStep(1)}>上一步</button></div></section>
    <section className="setup-card" id="setup-step-3" hidden={activeStep !== 3}><p>在 OBS 选择：场景 → 来源 → ＋ → 浏览器。取消“本地文件”，粘贴以下地址。</p><div className="copy-address"><code>{outputUrl}</code><button onClick={async () => { try { await navigator.clipboard.writeText(outputUrl); setCopied(true); } catch { setMessage('复制失败，请选中地址手动复制。'); } }}>{copied ? '地址已复制' : '复制输出地址'}</button></div><div className="obs-dimensions"><span><strong>1920</strong>宽度</span><span><strong>1080</strong>高度</span><span><strong>60 <small>FPS</small></strong>自定义帧率</span></div><p>取消“不可见时关闭来源”。需要声音时，勾选“通过 OBS 控制音频”。</p><p className="secondary-copy">输出页 {state.onboarding.pictureConfirmedAt ? '已人工检查画面' : '接入后，还需在 OBS 检查画面'}。{message.includes('复制失败') && message}</p><details className="inline-help"><summary>音频、录制轨道和来源刷新说明</summary><p>检查 OBS 高级音频属性中的监听与录制轨道。画面不更新时，在浏览器来源属性中点击“刷新当前页面缓存”。接入状态只表示页面连接，不代表画面和声音检查通过。</p></details><div className="step-actions"><button className="primary" onClick={() => nextStep(4)}>下一步：检查画面 →</button><button className="quiet-button" onClick={() => nextStep(2)}>上一步</button></div></section>
    <section className="setup-card" id="setup-step-4" hidden={activeStep !== 4}><p>先到直播台预览并上屏，再回到这里确认 OBS 的实际画面。</p><ol className="check-instructions"><li>进入直播台，选择“本场对阵”。</li><li>核对预览，点击底部“同步并显示”或“显示画面”。</li><li>在 OBS 确认双方、时间和赛制都正确。</li></ol><button disabled={!scheduleReady && !matchReady} onClick={() => matchReady ? navigate('templates') : prepareMatch()}>进入直播台上屏 →</button>{!matchReady && <p className="secondary-copy">将先把当天第 1 场设为本场，再进入直播台。</p>}<div className="confirmation-row"><button disabled={!connected || !state.live.visible} onClick={() => { void saveGuide({ pictureConfirmed: true }); }}>我已在 OBS 看到正确画面</button><span>{state.onboarding.pictureConfirmedAt ? `已确认 · ${new Date(state.onboarding.pictureConfirmedAt).toLocaleString()}` : '画面未验证'}</span></div><div className="step-actions"><button className="primary" disabled={!steps[3]} onClick={() => nextStep(5)}>下一步：检查声音 →</button><button className="quiet-button" onClick={() => nextStep(3)}>上一步</button></div></section>
    <section className="setup-card" id="setup-step-5" hidden={activeStep !== 5}><p>使用音频时，在直播台播放一段暂停或胜利提示音，再用 OBS 短录制回放确认。控制台预览保持静音。</p><button disabled={!connected || !(state.audioCues.pause.length || state.audioCues.victory.length || state.draft.bp.audio.tracks.length || state.draft.holding.videos.length)} onClick={() => { void saveGuide({ audioConfirmed: true }); }}>我已检查 OBS 的声音</button><p className="secondary-copy">{state.onboarding.audioConfirmedAt ? `已确认 · ${new Date(state.onboarding.audioConfirmedAt).toLocaleString()}` : '音频未验证。不使用音频时，可以保留此状态并完成准备。'}</p><div className="step-actions"><button className="primary" disabled={!connected || !steps[0] || !steps[1] || !steps[3]} onClick={() => { void saveGuide({ completed: true }); navigate('templates'); }}>完成准备，进入直播台 →</button><button className="quiet-button" onClick={() => nextStep(4)}>上一步</button></div></section>
    </div></div>
  </main>;
}

export function HelpPanel({ runtime, state, connected, serviceConnected, reopenGuide, stopService }: { runtime: RuntimeStatus | null; state: GraphicState; connected: boolean; serviceConnected: boolean; reopenGuide: () => void; stopService: () => void }) {
  const [copied, setCopied] = useState(false);
  const outputUrl = runtime?.outputUrl || `${location.origin}/render/live`;
  const [copyError, setCopyError] = useState('');
  return <main className="product-page help-page"><div className="page-heading"><div><span className="page-kicker">设置与帮助</span><h2>需要帮助，从这里找</h2><p>操作说明随程序提供，离线也能查看。</p></div><button onClick={reopenGuide}>重新进入首次引导 →</button></div>
    <div className="help-layout"><aside className="help-connection"><h3>接入 OBS</h3><p>添加一个浏览器来源，粘贴输出地址。</p><div className="copy-address"><code>{outputUrl}</code><button onClick={async () => { try { await navigator.clipboard.writeText(outputUrl); setCopied(true); setCopyError(''); } catch { setCopyError('复制失败，请选中地址手动复制。'); } }}>{copied ? '地址已复制' : '复制输出地址'}</button></div>{copyError && <p role="status">{copyError}</p>}<p className="secondary-copy">1920 × 1080 · 60 FPS<br />声音从 OBS 输出，控制台保持静音。</p><div className="health-summary"><span>{connected ? '本地服务已连接' : '服务或资料待恢复'}</span><span>输出页 {runtime?.outputClients ?? 0} 个已接入</span><span>{runtime?.export.message || '正在检查导出环境'}</span></div><details className="inline-help runtime-details"><summary>版本与诊断信息</summary><dl className="runtime-grid"><dt>版本</dt><dd>{runtime?.version || '读取中'}</dd><dt>构建</dt><dd>{runtime?.buildId || '未知'}</dd><dt>安装标识</dt><dd>{runtime?.installationId || '未知'}</dd><dt>本地服务</dt><dd>{serviceConnected ? connected ? '已连接' : '已接入，资料待读取或确认' : '未连接，最后状态可能过期'}</dd><dt>人工确认</dt><dd>画面{state.onboarding.pictureConfirmedAt ? '已确认' : '未验证'}；音频{state.onboarding.audioConfirmedAt ? '已确认' : '未验证'}</dd></dl></details></aside>
    <section className="help-topics" aria-label="操作帮助"><h3>操作与常见问题</h3><details className="setup-card"><summary>快速开始与日常播出</summary><ol><li>在资料库保存战队名称，按需上传 Logo 和七张地图背景。战队卡需要点击保存；地图上传后立即入库。</li><li>开播准备中填写 1–4 场赛程，点击“设为本场”。</li><li>直播台检查本场时间、双方与赛制，再配置 BP 的地图顺序和阵营。可用完整文本示例导入。</li><li>检查编辑预览，点击“同步并显示”。硬错误必须修正；缺失图片可确认后继续。</li><li>中场切换挂机草稿并上屏。倒计时使用独立的开始、暂停、继续、重置按钮。</li><li>下一场从赛程重新“设为本场”，核对 BP。收尾先隐藏画面、停止提示音，再停止本地服务。</li></ol></details>
    <details className="setup-card"><summary>OBS 浏览器来源、音频与刷新</summary><p>地址使用本页输出地址。1920 × 1080，60 FPS。保持“不可见时关闭来源”关闭，避免切场景时重建来源。勾选“通过 OBS 控制音频”，在音频混音器和高级音频属性中检查来源音量、监听与录制轨道。</p><p>画面没更新时，先确认服务已连接、输出页有接入、已同步并显示。然后右键浏览器来源 → 属性 → 刷新当前页面缓存。刷新会重新接入服务；请检查 BP 流程和音频是否处于预期位置。</p><p>预览页面及 PNG 导出不播放声音。命令发送成功不代表扬声器或录制轨道已有声音。正式播出前用短录制回放确认。</p></details>
    <details className="setup-card"><summary>保存失败、断线与常见故障</summary><ul><li>草稿自动保存。保存失败时保留输入，恢复服务后重试。重连内容不一致时选择保留本地输入或载入服务端草稿。</li><li>启动失败时，查看终端报错，确认已运行 npm ci 和 npm run setup。若端口 3190 已占用，请先检查旧服务是否仍在运行。</li><li>PNG 环境缺失时，在项目目录运行 npm run export:install，再运行 npm run export:check。</li><li>OBS 黑屏时，检查地址、来源尺寸、显示状态和图层遮挡。用“当前输出版本”核对服务端快照。</li><li>声音缺失时，检查上传分类、播放命令、OBS 浏览器音频设置、混音器、监听设备与录制轨道。</li></ul></details>
    <details className="setup-card"><summary>PNG 导出、迁移与源码更新</summary><p>直播台可导出编辑预览或当前输出版本。1920 × 1080 PNG 保存在资料目录的 exports 文件夹。</p><p>停止服务并备份 data 和 exports。使用 Git 安装的用户在项目目录依次运行 git pull --ff-only、npm ci、npm run setup。全部成功后运行 npm start。</p><p>换电脑或从旧版迁移时，在新目录安装源码，首次启动前复制原来的 data 和 exports，保留原目录作备份。请勿合并两个已有资料库。</p><p>更新后刷新控制台，并在 OBS 浏览器来源属性中点击“刷新当前页面缓存”。</p></details>
    <details className="setup-card service-stop"><summary>收尾与停止服务</summary><p>关闭控制台页面不会停止服务。停止服务会先隐藏画面并停止声音。运行中的倒计时保留原结束时间，重启不会自动暂停或重置；画面需要手动重新显示。</p><button className="danger" disabled={!connected} onClick={stopService}>停止 CSPL 服务…</button></details>
    </section></div>
  </main>;
}

import { Actions } from './actions';
import { Connection, type Execute } from './connection';
import type { BroadcastStatus, PanelProps } from './model';
import './panel.css';

const states = { pending: '等待', running: '执行中', success: '完成', failed: '失败', skipped: '未执行' };

function Receipt({ status, execute }: { status: BroadcastStatus | null; execute: Execute }) {
  const receipt = status?.receipt;
  if (!receipt && !status?.busy) return null;
  return <div className="bcast-section bcast-stack">
    <div className="bcast-row">
      <strong className="bcast-grow">{receipt ? `动作回执 · ${receipt.label}` : '正在连接 OBS…'}</strong>
      {status?.busy && <button type="button" className="bcast-alert" onClick={() => void execute('emergency')}>紧急停止</button>}
    </div>
    <div aria-live="polite">
      {receipt?.steps.map((step, index) => <div key={index} className="bcast-result">
        <span key={step.state} className={step.state === 'failed' || step.state === 'running' ? 'bcast-alert' : ''}>{states[step.state]}</span>
        <span>{index + 1}　{step.label}{step.error && <p className="bcast-alert">{step.error}</p>}</span>
      </div>)}
    </div>
    {(status?.canRetry || status?.canLocal) && <>
      <small>仅恢复此回执中的步骤。重试不会补跑未执行的步骤，执行新动作将替换回执。</small>
      <div className="bcast-row">
        {status.canRetry && <button type="button" disabled={!!status.busy} onClick={() => void execute('retry', { recoveryId: status.recoveryId })}>仅重试失败步骤</button>}
        {status.canLocal && <button type="button" disabled={!!status.busy} onClick={() => void execute('local-only', { recoveryId: status.recoveryId })}>仅执行剩余本地步骤</button>}
      </div>
    </>}
  </div>;
}

export function BroadcastPanel({ run, ...props }: PanelProps) {
  const { notify, status } = props;
  const execute: Execute = async (action, payload) => {
    try {
      await run(action, payload);
    } catch (error) {
      notify(error instanceof Error ? error.message : '导播操作失败，请查看回执');
    }
  };
  return <section className="bcast-panel" aria-label="OBS 与动作">
    <Connection {...props} execute={execute} />
    <Receipt status={status} execute={execute} />
    <details className="broadcast-advanced">
      <summary>高级：自定义动作编排（预设按钮已覆盖常规直播）</summary>
      <p className="broadcast-advanced-note">常规直播用直播台的预设按钮就够了。只有需要把多个步骤串起来、加延时或联动 OBS 场景时，才在这里编排动作。</p>
      <Actions {...props} execute={execute} />
    </details>
  </section>;
}

/* Native DSH Memory composer controls. Loaded through the DSH client module loader. */
(function registerDshMemoryUi(global) {
  const loader = global?.__ModuleLoader__;
  if (!loader || typeof loader.load !== 'function') return;

  loader.load({
    id: 'dsh-memory',
    factory(require) {
      const React = require('react');
      const h = React.createElement;
      const API_ROUTE = 'api/dsh-memory';
      const MODES = [
        { id: 'normal', label: '普通模式' },
        { id: 'smart', label: '智能模式' },
      ];
      const FEEDBACK = [
        { id: 'useful', label: '有用', title: '这条经验对当前任务有帮助', tone: 'success' },
        { id: 'irrelevant', label: '不相关', title: '仅本会话不参考这条经验', tone: 'muted' },
        { id: 'unhelpful', label: '无用', title: '这条经验不适合当前任务', tone: 'muted' },
        { id: 'deprecated', label: '已弃用', title: '标记为已弃用，并停用这条经验的自动参考', tone: 'warn' },
      ];
      const KIND_LABELS = {
        experience: '经验',
        memory: '记忆',
        knowledge: '知识卡',
        rule: '规范',
        template: '模板',
      };

      const T = {
        text: 'var(--dsw-alias-label-primary)',
        textSecondary: 'var(--dsw-alias-label-secondary)',
        textMuted: 'var(--dsw-alias-label-caption)',
        surface: 'var(--dsw-alias-bg-layer-2)',
        surfaceSubtle: 'var(--dsw-alias-bg-base)',
        border: 'var(--dsw-alias-border-l2)',
        borderSubtle: 'var(--dsw-alias-border-l1)',
        accent: 'var(--dsw-alias-state-business-primary)',
        accentSurface: 'var(--dsw-alias-state-business-tertiary)',
        activeBg: 'var(--dsw-alias-button-info-fill)',
        activeText: 'var(--dsw-alias-label-on-color)',
        success: 'var(--dsw-alias-state-success-primary)',
        warning: 'var(--dsw-alias-state-warn-label)',
        error: 'var(--dsw-alias-state-error-primary)',
        radius: 'var(--dsw-radius-sm)',
        radiusPill: '999px',
        shadow: 'var(--dsw-elevation-panel)',
        font: 'var(--dsw-font-family)',
      };

      const S = {
        root: {
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'flex-start',
          gap: '4px',
          minWidth: 0,
          maxWidth: '100%',
          pointerEvents: 'auto',
          color: T.text,
          fontFamily: T.font,
          fontSize: '12px',
          lineHeight: '18px',
        },
        row: {
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          flexWrap: 'wrap',
          gap: '5px',
          minWidth: 0,
          maxWidth: '100%',
          color: T.textSecondary,
        },
        group: {
          display: 'inline-flex',
          alignItems: 'center',
          padding: '1px',
          gap: '1px',
          border: `1px solid ${T.border}`,
          borderRadius: T.radiusPill,
          background: T.surfaceSubtle,
        },
        modeButton: active => ({
          appearance: 'none',
          border: 'none',
          borderRadius: T.radiusPill,
          padding: '1px 7px',
          font: 'inherit',
          fontSize: '11.5px',
          lineHeight: '17px',
          color: active ? T.activeText : T.textSecondary,
          background: active ? T.activeBg : T.surfaceSubtle,
          cursor: 'pointer',
        }),
        button: active => ({
          appearance: 'none',
          border: `1px solid ${active ? T.accent : T.border}`,
          borderRadius: T.radiusPill,
          padding: '1px 8px',
          font: 'inherit',
          fontSize: '11.5px',
          lineHeight: '17px',
          color: active ? T.accent : T.textSecondary,
          background: active ? T.accentSurface : T.surfaceSubtle,
          cursor: 'pointer',
          whiteSpace: 'nowrap',
        }),
        tinyButton: (active, tone) => ({
          appearance: 'none',
          border: `1px solid ${active ? T.accent : T.borderSubtle}`,
          borderRadius: T.radiusPill,
          padding: '0 6px',
          font: 'inherit',
          fontSize: '11px',
          lineHeight: '17px',
          color: active
            ? T.accent
            : tone === 'success' ? T.success : tone === 'warn' ? T.warning : T.textSecondary,
          background: active ? T.accentSurface : T.surfaceSubtle,
          cursor: 'pointer',
          whiteSpace: 'nowrap',
        }),
        hint: {
          color: T.textMuted,
          fontSize: '11px',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap',
          maxWidth: '260px',
        },
        warning: {
          color: T.warning,
          fontSize: '11px',
        },
        error: {
          color: T.error,
          fontSize: '11px',
        },
        notice: {
          color: T.textSecondary,
          fontSize: '11px',
        },
        panel: {
          display: 'flex',
          flexDirection: 'column',
          gap: '6px',
          width: 'min(620px, 100%)',
          maxWidth: '100%',
          minWidth: 0,
          maxHeight: 'min(48vh, 420px)',
          overflowY: 'auto',
          boxSizing: 'border-box',
          padding: '8px',
          border: `1px solid ${T.border}`,
          borderRadius: 'var(--dsw-radius-panel)',
          background: T.surface,
          color: T.text,
          boxShadow: T.shadow,
        },
        panelHeader: {
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '8px',
          color: T.textSecondary,
          fontSize: '11.5px',
        },
        list: {
          display: 'flex',
          flexDirection: 'column',
          gap: '5px',
        },
        card: {
          display: 'flex',
          flexDirection: 'column',
          gap: '4px',
          minWidth: 0,
          padding: '7px 8px',
          border: `1px solid ${T.borderSubtle}`,
          borderRadius: 'var(--dsw-radius-md)',
          background: T.surfaceSubtle,
        },
        cardHeader: {
          display: 'flex',
          alignItems: 'baseline',
          gap: '6px',
          minWidth: 0,
        },
        kind: {
          flex: 'none',
          padding: '0 5px',
          borderRadius: T.radius,
          background: T.accentSurface,
          color: T.accent,
          fontSize: '10.5px',
          lineHeight: '16px',
        },
        title: {
          color: T.text,
          fontSize: '12px',
          fontWeight: 600,
          overflowWrap: 'anywhere',
        },
        meta: {
          color: T.textMuted,
          fontSize: '11px',
          overflowWrap: 'anywhere',
        },
        actions: {
          display: 'flex',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '4px',
        },
        detail: {
          marginTop: '2px',
          padding: '6px 7px',
          border: `1px solid ${T.borderSubtle}`,
          borderRadius: T.radius,
          background: T.surface,
          color: T.textSecondary,
          fontSize: '11.5px',
          lineHeight: '17px',
          overflowWrap: 'anywhere',
        },
        pre: {
          margin: '3px 0 0',
          maxHeight: '160px',
          overflow: 'auto',
          whiteSpace: 'pre-wrap',
          wordBreak: 'break-word',
          fontFamily: 'inherit',
          color: T.text,
          fontSize: '11.5px',
          lineHeight: '17px',
        },
        link: {
          color: T.accent,
          textDecoration: 'underline',
        },
      };

      function safeSourceUrl(value) {
        return typeof value === 'string' && /^(?:https?:\/\/|\/(?!\/))/iu.test(value) ? value : null;
      }

      function messageOf(error, fallback) {
        const value = error && typeof error.message === 'string' ? error.message.trim() : '';
        return value ? value.slice(0, 300) : fallback;
      }

      function errorText(error, fallback) {
        if (!error || error.name === 'AbortError') return '';
        return messageOf(error, fallback);
      }

      function text(value) {
        return typeof value === 'string' && value ? value : '';
      }

      async function callApi(endpoint, payload, signal) {
        const url = new URL(API_ROUTE, globalThis.document?.baseURI ?? 'http://localhost/');
        const response = await globalThis.fetch(url, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          credentials: 'same-origin',
          body: JSON.stringify({ endpoint, payload }),
          ...(signal ? { signal } : {}),
        });
        const result = await response.json().catch(() => null);
        if (!response.ok || !result || result.ok !== true) {
          const error = new Error(result?.error?.message || '记忆服务暂时不可用');
          error.code = result?.error?.code || 'unavailable';
          error.status = response.status;
          error.details = result?.error?.details;
          throw error;
        }
        return result.value;
      }

      function learningLabel(learning) {
        if (learning.status === 'ready' && Number.isSafeInteger(learning.formed) && learning.formed >= 0) {
          return `本轮沉淀 (${learning.formed})`;
        }
        if (learning.status === 'pending') return '本轮沉淀 · 学习中';
        if (learning.status === 'error') return '本轮沉淀 · 学习失败';
        return '本轮沉淀 · 未知';
      }

      function learningPanel(learning, pendingId, resolve, refresh) {
        const candidates = Array.isArray(learning.candidates) ? learning.candidates : [];
        return h('div', { style: S.panel, role: 'region', 'aria-label': '本轮沉淀' },
          h('div', { style: S.panelHeader },
            h('span', null, learningLabel(learning)),
            h('button', { type: 'button', style: S.tinyButton(false), onClick: refresh }, '刷新'),
          ),
          learning.reason ? h('div', { style: learning.status === 'error' ? S.error : S.meta }, learning.reason) : null,
          learning.notice ? h('div', { style: { ...S.detail, whiteSpace: 'pre-wrap' } }, learning.notice) : null,
          candidates.length ? h('div', { style: S.meta }, `项目候选 (${candidates.length}) · 确认后才记为项目规则`) : null,
          candidates.length ? h('div', { style: S.list, role: 'list', 'aria-label': '学习候选' },
            candidates.map(item => h('div', { key: item.id, style: S.card, role: 'listitem' },
              h('div', { style: S.cardHeader },
                h('span', { style: S.kind }, item.stage === 'accepted' ? '交付物已接受 · 规则待确认' : '规则待确认'),
                h('span', { style: S.title }, item.cue),
              ),
              item.condition ? h('div', { style: S.meta }, `适用条件：${item.condition}`) : null,
              h('div', { style: S.detail }, `做法：${item.action}`),
              h('div', { style: S.actions },
                h('button', {
                  type: 'button', style: S.tinyButton(false, 'success'), disabled: Boolean(pendingId),
                  onClick: () => resolve(item.id, 'confirm'),
                }, '项目内记住'),
                h('button', {
                  type: 'button', style: S.tinyButton(false), disabled: Boolean(pendingId),
                  onClick: () => resolve(item.id, 'dismiss'),
                }, '忽略'),
                pendingId === item.id ? h('span', { style: S.meta, role: 'status' }, '处理中…') : null,
              ),
            )),
          ) : null,
        );
      }

      function MemoryControls(props) {
        const sessionId = typeof props?.sessionId === 'string' ? props.sessionId : '';
        const [state, setState] = React.useState(null);
        const [loading, setLoading] = React.useState(true);
        const [loadError, setLoadError] = React.useState('');
        const [syncError, setSyncError] = React.useState('');
        const [actionError, setActionError] = React.useState('');
        const [notice, setNotice] = React.useState('');
        const [switching, setSwitching] = React.useState('');
        const [panel, setPanel] = React.useState('');
        const open = panel === 'references';
        const learningOpen = panel === 'learning';
        const [pendingCandidate, setPendingCandidate] = React.useState('');
        const [panelLoading, setPanelLoading] = React.useState(false);
        const [pendingFeedback, setPendingFeedback] = React.useState('');
        const [feedbackErrors, setFeedbackErrors] = React.useState({});
        const [views, setViews] = React.useState({});
        const mounted = React.useRef(true);
        const stateRef = React.useRef(null);
        const syncRef = React.useRef({});
        const sessionRef = React.useRef(sessionId);

        sessionRef.current = sessionId;

        React.useEffect(() => {
          mounted.current = true;
          return () => { mounted.current = false; };
        }, []);

        const startRequest = React.useCallback(() => {
          const scope = syncRef.current;
          const version = ++scope.version;
          const active = () => mounted.current && sessionRef.current === sessionId && scope === syncRef.current;
          const latest = () => active() && version === scope.version;
          const apply = next => {
            if (!latest()) return false;
            const previous = stateRef.current;
            if (Number.isFinite(next.updatedAt) && Number.isFinite(previous?.updatedAt)
              && next.updatedAt < previous.updatedAt) return false;
            if (previous?.learning?.turn !== next.learning?.turn || previous?.project?.id !== next.project?.id) {
              scope.turnVersion += 1;
              setViews({});
              setFeedbackErrors({});
              setActionError('');
              setNotice('');
            }
            stateRef.current = next;
            setState(next);
            setLoadError('');
            setSyncError('');
            setLoading(false);
            return true;
          };
          return { active, latest, apply };
        }, [sessionId]);

        const fetchState = React.useCallback(async ({ quiet = false, signal, background = false } = {}) => {
          const scope = syncRef.current;
          if (!sessionId || scope.sessionId !== sessionId || (background && scope.reading)) return;
          const request = startRequest();
          scope.reading = request;
          if (!quiet) setLoading(true);
          try {
            const next = await callApi('get-state', { sessionId }, signal);
            request.apply(next);
          } catch (error) {
            if (request.latest() && error?.name !== 'AbortError') {
              const message = errorText(error, '无法读取当前项目的记忆状态');
              if (stateRef.current) setSyncError(message);
              else setLoadError(message);
              setLoading(false);
            }
          } finally {
            if (scope.reading === request) scope.reading = null;
          }
        }, [sessionId, startRequest]);

        React.useEffect(() => {
          syncRef.current = { sessionId, version: 0, turnVersion: 0 };
          stateRef.current = null;
          if (!sessionId) return undefined;
          setState(null);
          setLoading(true);
          setLoadError('');
          setSyncError('');
          setActionError('');
          setNotice('');
          setSwitching('');
          setPanel('');
          setPendingCandidate('');
          setPanelLoading(false);
          setPendingFeedback('');
          setFeedbackErrors({});
          setViews({});
          const controller = typeof AbortController === 'function' ? new AbortController() : null;
          fetchState({ quiet: true, signal: controller?.signal }).catch(() => {});
          return () => { controller?.abort(); };
        }, [sessionId, fetchState]);

        const learning = state?.learning;
        const pollMs = panel ? 3000 : learning?.status === 'pending' ? 5000 : 15000;
        React.useEffect(() => {
          if (!sessionId || typeof globalThis.setInterval !== 'function') return undefined;
          const refresh = () => {
            if (globalThis.document?.hidden) return;
            fetchState({ quiet: true, background: true });
          };
          const timer = globalThis.setInterval(refresh, pollMs);
          globalThis.document?.addEventListener?.('visibilitychange', refresh);
          return () => {
            globalThis.clearInterval?.(timer);
            globalThis.document?.removeEventListener?.('visibilitychange', refresh);
          };
        }, [pollMs, sessionId, fetchState]);

        const switchMode = React.useCallback(async mode => {
          if (!sessionId || switching || !state || state.mode === mode) return;
          if (mode === 'smart' && state.smart?.available === false) return;
          const request = startRequest();
          setSwitching(mode);
          setActionError('');
          setNotice('');
          try {
            const next = await callApi('set-mode', { sessionId, mode });
            if (!request.active()) return;
            if (!next || next.mode !== mode) {
              setActionError('模式切换未生效，当前模式未改变');
              setSyncError('模式切换结果未确认');
              return;
            }
            if (!request.apply(next)) return fetchState({ quiet: true });
            if (next.notice) setNotice(next.notice);
          } catch (error) {
            if (request.active() && error?.name !== 'AbortError') {
              setActionError(errorText(error, '无法切换当前项目的记忆模式'));
            }
          } finally {
            if (request.active()) setSwitching('');
          }
        }, [sessionId, switching, state, startRequest, fetchState]);

        const togglePanel = async name => {
          const next = panel === name ? '' : name;
          setPanel(next);
          setActionError('');
          const scope = syncRef.current;
          const refresh = {};
          scope.panelRefresh = refresh;
          setPanelLoading(Boolean(next));
          if (!next) return;
          await fetchState({ quiet: true });
          if (mounted.current && syncRef.current === scope && scope.panelRefresh === refresh) setPanelLoading(false);
        };

        const loadDetails = React.useCallback(async (reference, part) => {
          if (!sessionId || !reference?.id) return;
          const scope = syncRef.current;
          const turnVersion = scope.turnVersion;
          const currentTurn = () => mounted.current && sessionRef.current === sessionId
            && syncRef.current === scope && scope.turnVersion === turnVersion;
          const current = views[reference.id];
          if (current?.data) {
            if (!currentTurn()) return;
            setViews(previous => {
              const existing = previous[reference.id];
              if (!existing?.data) return previous;
              return {
                ...previous,
                [reference.id]: {
                  ...existing,
                  original: part === 'original' ? !existing.original : existing.original,
                  source: part === 'source' ? !existing.source : existing.source,
                },
              };
            });
            return;
          }
          if (current?.loading) return;
          setViews(previous => ({
            ...previous,
            [reference.id]: {
              ...(previous[reference.id] || {}),
              loading: true,
              error: '',
              original: previous[reference.id]?.original ?? false,
              source: previous[reference.id]?.source ?? false,
            },
          }));
          try {
            const data = await callApi('read-reference', { sessionId, referenceId: reference.id, part: 'all' });
            if (!currentTurn()) return;
            setViews(previous => ({
              ...previous,
              [reference.id]: {
                data,
                loading: false,
                error: '',
                original: part === 'original' ? true : Boolean(previous[reference.id]?.original),
                source: part === 'source' ? true : Boolean(previous[reference.id]?.source),
              },
            }));
          } catch (error) {
            if (currentTurn() && error?.name !== 'AbortError') {
              setViews(previous => ({
                ...previous,
                [reference.id]: {
                  ...(previous[reference.id] || {}),
                  loading: false,
                  error: errorText(error, '无法读取原文或来源'),
                  original: previous[reference.id]?.original ?? false,
                  source: previous[reference.id]?.source ?? false,
                },
              }));
            }
          }
        }, [sessionId, views]);

        const sendFeedback = React.useCallback(async (reference, feedback) => {
          if (!sessionId || !reference?.id || pendingFeedback) return;
          if (reference.canFeedback === false) return;
          const request = startRequest();
          const pendingKey = `${reference.id}:${feedback}`;
          setPendingFeedback(pendingKey);
          setFeedbackErrors(previous => ({ ...previous, [reference.id]: '' }));
          setActionError('');
          try {
            const result = await callApi('feedback', { sessionId, referenceId: reference.id, feedback });
            if (!request.active()) return;
            if (!result?.state || result.feedback !== feedback) {
              setFeedbackErrors(previous => ({ ...previous, [reference.id]: '反馈未确认保存' }));
              return;
            }
            if (!request.apply(result.state)) return fetchState({ quiet: true });
            if (result.notice) setNotice(result.notice);
          } catch (error) {
            if (request.active() && error?.name !== 'AbortError') {
              setFeedbackErrors(previous => ({
                ...previous,
                [reference.id]: errorText(error, '反馈未保存，请稍后重试'),
              }));
            }
          } finally {
            if (request.active()) setPendingFeedback('');
          }
        }, [sessionId, pendingFeedback, startRequest, fetchState]);

        const resolveCandidate = async (candidateId, operation) => {
          const scope = syncRef.current;
          if (scope.resolving || state !== stateRef.current) return;
          scope.resolving = true;
          const request = startRequest();
          setPendingCandidate(candidateId);
          setActionError('');
          setNotice('');
          try {
            const result = await callApi('resolve-candidate', { sessionId, candidateId, operation });
            if (!request.active()) return;
            if (!result?.state || result.candidateId !== candidateId || result.operation !== operation) {
              throw new Error('候选处理结果未确认，请刷新核对。');
            }
            if (!request.apply(result.state)) return fetchState({ quiet: true });
            if (result.state.learning?.turn !== learning.turn) return;
            const after = result.state.learning?.candidates?.find(item => item.id === candidateId);
            if (after) {
              setActionError('候选状态尚未同步，请刷新核对。');
            } else {
              setNotice(operation === 'confirm' ? '已在当前项目记住。' : '已忽略这条候选。');
            }
          } catch (error) {
            if (request.active() && stateRef.current?.learning?.turn === learning.turn) {
              setActionError(errorText(error, '候选处理失败，请刷新后重试。'));
            }
          } finally {
            scope.resolving = false;
            if (request.active()) setPendingCandidate('');
          }
        };

        if (!sessionId) return null;

        if (syncRef.current.sessionId !== sessionId || (!state && loading)) {
          return h('div', { style: S.root, 'data-dsh-memory': 'loading' },
            h('div', { style: S.row },
              h('span', { style: S.hint, role: 'status' }, '记忆 · 加载中…'),
            ),
          );
        }

        if (!state && loadError) {
          return h('div', { style: S.root, 'data-dsh-memory': 'error' },
            h('div', { style: S.row },
              h('span', { style: S.error, role: 'alert', title: loadError }, `记忆不可用：${loadError}`),
              h('button', {
                type: 'button',
                style: S.button(false),
                onClick: () => { fetchState().catch(() => {}); },
              }, '重试'),
            ),
          );
        }

        if (!state) {
          return h('div', { style: S.root, 'data-dsh-memory': 'error' },
            h('div', { style: S.row },
              h('span', { style: S.error, role: 'alert' }, '记忆不可用'),
              h('button', {
                type: 'button',
                style: S.button(false),
                onClick: () => { fetchState().catch(() => {}); },
              }, '重试'),
            ),
          );
        }

        if (state.project?.id === 'unavailable') {
          return h('div', { style: S.root, 'data-dsh-memory': 'unavailable', role: 'status' },
            h('div', { style: S.row },
              h('span', { style: S.hint, title: state.smart?.reason || '当前会话没有工作目录' }, '记忆：当前会话未绑定工作目录，未启用'),
            ),
          );
        }

        const smart = state.smart || {};
        const references = Array.isArray(state.references) ? state.references : [];
        const smartUnavailable = state.mode === 'smart' && smart.available === false;
        const smartUnverified = state.mode === 'smart' && smart.available !== false && smart.reason && !['ready', 'local_ready', 'remote_ready'].includes(smart.status);
        const currentModeLabel = state.mode === 'smart' ? '智能模式' : '普通模式';
        const modeHint = smartUnavailable
          ? `智能模型不可用${smart.reason ? `：${smart.reason}` : ''}`
          : smartUnverified
            ? smart.reason
          : smart.available === false && smart.reason
            ? `智能模式不可用：${smart.reason}`
            : '';

        return h('div', { style: S.root, 'data-dsh-memory': 'ready', 'data-mode': state.mode },
          h('div', { style: S.row },
            h('span', { style: S.hint, title: `当前项目：${state.project?.name || '当前项目'}` },
              `项目：${state.project?.name || '当前项目'} · ${currentModeLabel}`,
            ),
            h('div', { style: S.group, role: 'group', 'aria-label': '记忆模式' },
              MODES.map(mode => {
                const active = state.mode === mode.id;
                const unavailable = mode.id === 'smart' && smart.available === false;
                const disabled = switching !== '' || unavailable;
                return h('button', {
                  key: mode.id,
                  type: 'button',
                  style: {
                    ...S.modeButton(active),
                    cursor: disabled ? 'not-allowed' : 'pointer',
                    opacity: disabled ? 0.55 : 1,
                  },
                  disabled,
                  'aria-pressed': active,
                  title: unavailable ? (smart.reason || '智能模型不可用') : mode.id === 'smart' && smart.reason ? smart.reason : `切换到${mode.label}`,
                  onClick: () => { switchMode(mode.id).catch(() => {}); },
                }, switching === mode.id ? `${mode.label}…` : mode.label);
              }),
            ),
            h('button', {
              type: 'button',
              style: S.button(open),
              'aria-expanded': open,
              onClick: () => { togglePanel('references'); },
            }, `本次参考${open && panelLoading ? '…' : ` (${references.length})`}`),
            learning ? h('button', {
              type: 'button',
              style: S.button(learningOpen),
              'aria-expanded': learningOpen,
              title: learning.reason || learning.notice || '查看本轮学习情况',
              onClick: () => { togglePanel('learning'); },
            }, learningLabel(learning)) : null,
            modeHint ? h('span', { style: S.warning, title: modeHint }, modeHint) : null,
          ),
          actionError ? h('div', { style: S.error, role: 'alert' }, actionError) : null,
          notice ? h('div', { style: S.notice, role: 'status' }, notice) : null,
          syncError ? h('div', { style: S.warning, role: 'status' }, `同步中断：${syncError}`) : null,
          learningOpen && learning
            ? learningPanel(learning, pendingCandidate, resolveCandidate, () => fetchState({ quiet: true }))
            : null,
          open ? h('div', { style: S.panel, role: 'region', 'aria-label': '本次参考' },
            h('div', { style: S.panelHeader },
              h('span', null, `当前项目：${state.project?.name || '当前项目'} · ${currentModeLabel}`),
              h('button', {
                type: 'button',
                style: S.tinyButton(false),
                onClick: () => { fetchState({ quiet: true }).catch(() => {}); },
              }, '刷新'),
            ),
            panelLoading ? h('div', { style: S.meta, role: 'status' }, '正在刷新本次参考…') : null,
            references.length === 0
              ? h('div', { style: S.meta }, '本次没有参考记忆或经验。')
              : h('div', { style: S.list, role: 'list' }, references.map(reference => {
                const view = views[reference.id] || {};
                const data = view.data;
                const feedbackError = feedbackErrors[reference.id] || '';
                const itemPending = typeof pendingFeedback === 'string' && pendingFeedback.startsWith(`${reference.id}:`);
                const feedbackDisabled = Boolean(pendingFeedback) || reference.canFeedback === false;
                const kindLabel = KIND_LABELS[reference.kind] || '记忆';
                const sourceUrl = safeSourceUrl(data?.source?.url);
                const originalOpen = Boolean(view.original);
                const sourceOpen = Boolean(view.source);
                return h('div', { key: reference.id, style: S.card, role: 'listitem' },
                  h('div', { style: S.cardHeader },
                    h('span', { style: S.kind }, kindLabel),
                    h('span', { style: S.title }, text(reference.title) || '未命名参考'),
                    reference.status === 'question' ? h('span', { style: S.warning }, '待确认') : null,
                  ),
                  reference.sourceSessionTitle
                    ? h('div', { style: S.meta }, `来源会话：${reference.sourceSessionTitle}`)
                    : null,
                  reference.reason
                    ? h('div', { style: S.meta }, `原因：${reference.reason}`)
                    : null,
                  h('div', { style: S.actions },
                    reference.canOpenOriginal !== false
                      ? h('button', {
                        type: 'button',
                        style: S.tinyButton(originalOpen),
                        'aria-expanded': originalOpen,
                        disabled: Boolean(view.loading),
                        onClick: () => { loadDetails(reference, 'original').catch(() => {}); },
                      }, view.loading ? '原文…' : '原文')
                      : null,
                    reference.canOpenSource !== false
                      ? h('button', {
                        type: 'button',
                        style: S.tinyButton(sourceOpen),
                        'aria-expanded': sourceOpen,
                        disabled: Boolean(view.loading),
                        onClick: () => { loadDetails(reference, 'source').catch(() => {}); },
                      }, view.loading ? '来源…' : '来源')
                      : null,
                    h('div', { style: S.actions, role: 'group', 'aria-label': '这条参考是否有用' },
                      FEEDBACK.map(option => {
                        const selected = reference.feedback === option.id;
                        const optionPending = pendingFeedback === `${reference.id}:${option.id}`;
                        const disabled = feedbackDisabled;
                        return h('button', {
                          key: option.id,
                          type: 'button',
                          style: {
                            ...S.tinyButton(selected, option.tone),
                            cursor: disabled ? 'not-allowed' : 'pointer',
                            opacity: disabled ? 0.55 : 1,
                          },
                          disabled,
                          'aria-pressed': selected,
                          title: reference.canFeedback === false ? '这条参考目前不支持反馈' : option.title,
                          onClick: () => { sendFeedback(reference, option.id).catch(() => {}); },
                        }, optionPending ? `${option.label}…` : option.label);
                      }),
                    ),
                  ),
                  view.error
                    ? h('div', { style: S.error, role: 'alert' }, view.error)
                    : null,
                  originalOpen
                    ? h('div', { style: S.detail, role: 'region', 'aria-label': '原文' },
                      h('div', { style: S.meta }, '原文'),
                      data?.originalText
                        ? h('pre', { style: S.pre }, data.originalText)
                        : h('div', { style: S.meta }, '没有可展示的原文。'),
                      data?.originalTruncated
                        ? h('div', { style: S.meta }, '原文较长，当前仅展示部分内容。')
                        : null,
                    )
                    : null,
                  sourceOpen
                    ? h('div', { style: S.detail, role: 'region', 'aria-label': '来源' },
                      h('div', { style: S.meta }, '来源'),
                      data?.source?.sessionTitle
                        ? h('div', null, `来源会话：${data.source.sessionTitle}`)
                        : null,
                      data?.source?.title || data?.source?.label
                        ? h('div', null, `来源：${data.source.title || data.source.label}`)
                        : null,
                      data?.source?.excerpt
                        ? h('pre', { style: S.pre }, data.source.excerpt)
                        : null,
                      sourceUrl
                        ? h('a', {
                          href: sourceUrl,
                          target: '_blank',
                          rel: 'noopener noreferrer',
                          style: S.link,
                        }, '打开来源')
                        : null,
                      !data?.source || (!data.source.sessionTitle && !data.source.title && !data.source.label && !data.source.excerpt && !sourceUrl)
                        ? h('div', { style: S.meta }, '没有可展示的来源信息。')
                        : null,
                    )
                    : null,
                  feedbackError
                    ? h('div', { style: S.error, role: 'alert' }, feedbackError)
                    : null,
                );
              })),
          ) : null,
          state.truncated ? h('div', { style: S.meta }, `列表较长，仅显示最近的 ${references.length} 条。`) : null,
        );
      }

      return {
        inject: ['slots'],
        apply(ctx) {
          ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register({
            name: 'conversation.composer.dock',
            id: 'dsh-memory-controls',
            order: 30,
            label: '记忆模式、本次参考与本轮沉淀',
          }, MemoryControls));
        },
      };
    },
  });
})(typeof window !== 'undefined' ? window : globalThis);

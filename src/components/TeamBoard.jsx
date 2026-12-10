import { Plus, Trash2, Trophy, UserPlus, X } from 'lucide-react';
import Tooltip from './Tooltip.jsx';
import { EditableName, AddName } from './NameField.jsx';
import { isOver, isActive, FINISH_WON, FINISH_OUT } from '../rules/index.js';
import { canJudge } from '../buzzer/eligibility.js';
import BuzzOrderBadge from './buzzer/BuzzOrderBadge.jsx';
import Pop from './Pop.jsx';
import QuestionBar from './QuestionBar.jsx';
import { teamResults, isSlotLocked } from '../rules/aql.js';

const RESULT_BADGES = {
  [FINISH_WON]: { label: '勝ち', className: 'bg-lamp/15 text-lamp border-lamp/40' },
  [FINISH_OUT]: { label: '敗退', className: 'bg-ng/15 text-ng border-ng/40' },
  draw: { label: '引き分け', className: 'bg-panel-edge/60 text-ink border-panel-edge' },
};

const ADD_BUTTON = 'flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-sm font-semibold bg-panel-edge/60 text-ink hover:bg-panel-edge transition-colors';

// 枠: 番号・名前・点・○✕を1行に並べる
function SlotRow({ slot, number, rule, disabled, answering, order, editable, dispatch }) {
  const names = slot.members.join('・');
  const lockedOut = isSlotLocked(slot);

  const answer = (result) => {
    if (disabled) return;
    dispatch({ type: 'answer/record', payload: { playerId: slot.id, result } });
  };

  const handleRemove = () => {
    if (window.confirm(`${number}番の枠（${names}）を削除しますか？`)) {
      dispatch({ type: 'slot/remove', payload: { id: slot.id } });
    }
  };

  return (
    <li className={`flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border px-3 py-2 ${answering ? 'border-ok ring-4 ring-ok/40' : 'border-panel-edge'} ${lockedOut ? 'bg-panel-edge/40' : ''}`}>
      {order ? (
        <BuzzOrderBadge order={order} className="shrink-0" />
      ) : (
        <span className="w-5 shrink-0 text-center text-sm font-bold text-ink-dim tabular-nums">{number}</span>
      )}

      <div className="flex-1 min-w-24">
        <ul className="flex flex-col items-start">
          {slot.members.map((name, i) => (
            <li key={i} className="flex items-center gap-1 max-w-full">
              <EditableName
                name={name}
                label="名前"
                onRename={(next) => dispatch({ type: 'member/rename', payload: { slotId: slot.id, index: i, name: next } })}
                className="text-base font-semibold text-ink leading-snug"
              />
              {slot.members.length > 1 && (
                <Tooltip label="この人を外す" data-share-hide>
                  <button
                    type="button"
                    onClick={() => dispatch({ type: 'member/remove', payload: { slotId: slot.id, index: i } })}
                    className="p-1.5 rounded-lg text-ink-dim hover:text-ng hover:bg-ng/15 transition-colors"
                    aria-label={`${name} を枠から外す`}
                  >
                    <X size={14} />
                  </button>
                </Tooltip>
              )}
            </li>
          ))}
        </ul>
        {slot.members.length < rule.params.members && (
          <div data-share-hide className="mt-0.5">
            <AddName
              label="人を追加"
              icon={<UserPlus size={12} />}
              placeholder="名前"
              onAdd={(name) => dispatch({ type: 'member/add', payload: { slotId: slot.id, name } })}
              buttonClassName="flex items-center gap-1 py-1 rounded-lg text-xs text-ink-dim hover:text-ink transition-colors"
            />
          </div>
        )}
      </div>

      <div className="ml-auto flex items-center gap-2">
        {/* 敗退したチームには付けない。復活しないので「解答権なし」と出すと待てば戻ると読める */}
        {lockedOut && isActive(slot) ? (
          <span className="px-2 py-0.5 rounded-full border text-xs font-bold leading-none whitespace-nowrap bg-ng/15 text-ng border-ng/40">解答権なし</span>
        ) : (
          slot.wrong > 0 && <span className="text-sm font-bold text-ng whitespace-nowrap">✕{slot.wrong}</span>
        )}
        <Pop value={slot.score} className="min-w-8 text-right text-3xl font-black text-lamp tabular-nums leading-none" />
        <div data-share-hide className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => answer('correct')}
            disabled={disabled}
            className="w-11 py-1.5 rounded-xl bg-ok/15 hover:bg-ok/30 text-ok font-bold text-lg border border-ok/40 transition-colors active:scale-95 disabled:cursor-not-allowed disabled:opacity-50"
            aria-label={`${names} に○`}
          >
            ○
          </button>
          <button
            type="button"
            onClick={() => answer('wrong')}
            disabled={disabled}
            className="w-11 py-1.5 rounded-xl bg-ng/15 hover:bg-ng/30 text-ng font-bold text-lg border border-ng/40 transition-colors active:scale-95 disabled:cursor-not-allowed disabled:opacity-50"
            aria-label={`${names} に✕`}
          >
            ✕
          </button>
          {editable && (
            <Tooltip label="枠を削除" align="end">
              <button
                type="button"
                onClick={handleRemove}
                className="p-2 rounded-lg text-ink-dim hover:text-ng hover:bg-ng/15 transition-colors"
                aria-label={`${number}番の枠（${names}）を削除`}
              >
                <Trash2 size={16} />
              </button>
            </Tooltip>
          )}
        </div>
      </div>
    </li>
  );
}

function TeamPanel({ team, slots, result, rule, judge, answeringId, buzzOrder, editable, dispatch, onWinner }) {
  const badge = RESULT_BADGES[result.result];
  const { target } = rule.params;

  const handleRemove = () => {
    if (window.confirm(`チーム「${team.name}」を削除しますか？（枠も消えます）`)) {
      dispatch({ type: 'team/remove', payload: { id: team.id } });
    }
  };

  return (
    <section
      aria-label={team.name}
      className={`bg-panel rounded-2xl border shadow-md p-4 flex flex-col gap-3 ${
        result.result === FINISH_WON ? 'border-lamp ring-2 ring-lamp/30' : 'border-panel-edge'
      } ${result.result === FINISH_OUT ? 'opacity-60' : ''}`}
    >
      <div className="flex items-start gap-2">
        <h2 className="flex-1 min-w-0">
          <EditableName
            name={team.name}
            label="チーム名"
            onRename={(name) => dispatch({ type: 'team/rename', payload: { id: team.id, name } })}
            className="text-xl font-bold text-ink leading-snug"
          />
        </h2>
        {badge && (
          <span className={`shrink-0 mt-1 px-2 py-1 rounded-full border text-xs font-bold leading-none ${badge.className}`}>{badge.label}</span>
        )}
        <div data-share-hide className="flex">
          <Tooltip label="優勝確定" align="end">
            <button
              type="button"
              onClick={() => onWinner({ name: team.name, summary: `${result.score ?? 0} ポイント` })}
              className="p-2 rounded-lg text-ink-dim hover:text-lamp hover:bg-lamp/15 transition-colors"
              aria-label={`${team.name} を優勝者に設定`}
            >
              <Trophy size={16} />
            </button>
          </Tooltip>
          {editable && (
            <Tooltip label="チームを削除" align="end">
              <button
                type="button"
                onClick={handleRemove}
                className="p-2 rounded-lg text-ink-dim hover:text-ng hover:bg-ng/15 transition-colors"
                aria-label={`${team.name} を削除`}
              >
                <Trash2 size={16} />
              </button>
            </Tooltip>
          )}
        </div>
      </div>

      <p className="flex flex-wrap items-baseline justify-center gap-x-2 tabular-nums">
        <Pop value={result.score ?? '−'} className="text-5xl font-black text-lamp leading-none" />
        <span className="text-lg font-bold text-ink-dim">/ {target}</span>
      </p>

      {slots.length > 0 && (
        <ul className="flex flex-col gap-2">
          {slots.map((slot, i) => (
            <SlotRow key={slot.id} slot={slot} number={i + 1} rule={rule} disabled={judge(slot.id) != null} answering={slot.id === answeringId} order={buzzOrder?.[slot.id] ?? null} editable={editable} dispatch={dispatch} />
          ))}
        </ul>
      )}

      {editable && slots.length < rule.params.slots && (
        <div data-share-hide>
          <AddName
            label="枠を追加"
            icon={<Plus size={15} />}
            placeholder={`${slots.length + 1}番の人の名前`}
            keepOpen
            onAdd={(name) => dispatch({ type: 'slot/add', payload: { teamId: team.id, name } })}
            buttonClassName={ADD_BUTTON}
          />
        </div>
      )}
    </section>
  );
}

// チーム戦（AQL）のボード。チームごとの枠に○✕を付ける
export default function TeamBoard({ teams, slots, rule, questionNo, answeringId = null, buzzOrder = null, editable, dispatch, onWinner }) {
  const bar = <QuestionBar rule={rule} players={slots} questionNo={questionNo} dispatch={dispatch} />;

  if (teams.length === 0) {
    return (
      <div>
        {bar}
        <div className="flex flex-col items-center justify-center py-20 text-ink-dim rounded-2xl border border-dashed border-panel-edge">
          <p className="text-lg font-medium">チームがありません</p>
          <p data-share-hide className="text-sm mt-1">「チームを追加」ボタンから追加してください</p>
        </div>
      </div>
    );
  }

  const over = isOver(rule, questionNo);
  const judge = (id) => canJudge({ rule, slots, questionNo }, id);
  const results = teamResults(teams, slots, over);

  return (
    <div>
      {bar}
      {!editable && (
        <p data-share-hide className="mb-3 text-sm text-ink-dim">試合中はチームと枠の数を変えられません。変えるときは「スコアリセット」を押してください。</p>
      )}
      <div className={`grid grid-cols-1 lg:grid-cols-2 gap-4 items-start ${teams.length >= 3 ? 'xl:grid-cols-3' : ''}`}>
        {teams.map((team) => (
          <TeamPanel
            key={team.id}
            team={team}
            slots={slots.filter((s) => s.teamId === team.id)}
            result={results.get(team.id)}
            rule={rule}
            judge={judge}
            answeringId={answeringId}
            buzzOrder={buzzOrder}
            editable={editable}
            dispatch={dispatch}
            onWinner={onWinner}
          />
        ))}
      </div>
    </div>
  );
}

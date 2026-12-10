import { useRef, useState } from 'react';
import { Upload, SlidersHorizontal, Users, Smartphone } from 'lucide-react';
import { parseQuestionsCsv } from '../lib/csv.js';
import { getRule } from '../rules/index.js';
import { canEditTeams } from '../store/reducer.js';
import { AddName } from './NameField.jsx';
import AddPlayerForm from './AddPlayerForm.jsx';
import RuleSettings from './RuleSettings.jsx';

// 準備バー: 進行前のセットアップ操作（CSV・プレイヤー追加・ルール設定）をまとめる
export default function Toolbar({ state, dispatch, buzzerOn = false, onBuzzer }) {
  const fileInputRef = useRef(null);
  const ruleButtonRef = useRef(null);
  const [showRules, setShowRules] = useState(false);

  // ルール設定を閉じたら、開いたボタンへフォーカスを戻す（キーボードで続けて操作できるように）
  const closeRules = () => {
    setShowRules(false);
    ruleButtonRef.current?.focus();
  };

  const handleImportClick = () => {
    fileInputRef.current.value = '';
    fileInputRef.current.click();
  };

  const handleFileChange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const questions = await parseQuestionsCsv(file);
      dispatch({ type: 'questions/import', payload: { questions } });
    } catch (err) {
      dispatch({
        type: 'ui/setImportError',
        payload: { message: err.message },
      });
    }
  };

  // 履歴が空で問題も0問なら、確認なしで切り替える（docs/plan-rules.md「ルールを切り替えたときの扱い」）
  const canSwitchFreely = state.history.length === 0 && state.questionNo === 0;

  return (
    <div className="flex flex-wrap items-center gap-2">
      <input
        ref={fileInputRef}
        type="file"
        accept=".csv,text/csv"
        className="hidden"
        onChange={handleFileChange}
      />

      {getRule(state.rule.id).usesTeams ? (
        canEditTeams(state) && (
          <AddName
            label="チームを追加"
            icon={<Users size={16} />}
            placeholder="チーム名"
            onAdd={(name) => dispatch({ type: 'team/add', payload: { name } })}
            isDuplicate={(name) => state.teams.some((t) => t.name === name)}
            buttonClassName="flex items-center gap-1.5 px-3 py-2 rounded-xl text-sm font-semibold bg-lamp text-stage hover:bg-lamp/85 transition-colors"
          />
        )
      ) : (
        <AddPlayerForm dispatch={dispatch} />
      )}

      <button
        onClick={handleImportClick}
        className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-sm font-semibold bg-panel text-ink hover:bg-panel-edge border border-panel-edge transition-colors"
      >
        <Upload size={16} />
        CSV インポート
      </button>

      <button
        onClick={onBuzzer}
        aria-pressed={buzzerOn}
        className={`ml-auto flex items-center gap-1.5 px-3 py-2 rounded-xl text-sm font-semibold border transition-colors ${
          buzzerOn ? 'bg-lamp/15 text-lamp border-lamp/40 hover:bg-lamp/25' : 'bg-panel text-ink border-panel-edge hover:bg-panel-edge'
        }`}
        title={buzzerOn ? 'スマホ早押しを止める' : '参加者のスマホを早押しボタンにする'}
      >
        <Smartphone size={16} />
        {buzzerOn ? 'スマホ早押し: 入' : 'スマホ早押し'}
      </button>

      <button
        ref={ruleButtonRef}
        onClick={() => setShowRules((v) => !v)}
        aria-expanded={showRules}
        className={`flex items-center gap-1.5 px-3 py-2 rounded-xl text-sm font-semibold border transition-colors ${
          showRules ? 'bg-lamp text-stage border-lamp hover:bg-lamp/85' : 'bg-panel text-ink border-panel-edge hover:bg-panel-edge'
        }`}
        title="ルールを選ぶ"
      >
        <SlidersHorizontal size={16} />
        ルール: {getRule(state.rule.id).name}
      </button>

      {showRules && (
        <RuleSettings
          rule={state.rule}
          teams={state.teams}
          slots={state.slots}
          canSwitchFreely={canSwitchFreely}
          dispatch={dispatch}
          onClose={closeRules}
        />
      )}
    </div>
  );
}

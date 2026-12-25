// ボードで鳴らす音を、状態の前後から決める純関数（docs/spec-board-answer.md「音」）
// buzz（1番が決まった） / correct（○を付けた） / wrong（✕を付けた） / null
export function soundCue(prev, next) {
  if (prev.buzz.order.length === 0 && next.buzz.order.length > 0) {
    // 確定を元に戻すと押した順も戻る。押されたわけではないので鳴らさない
    return prev.app === next.app ? 'buzz' : null;
  }

  // 新しく付いた○✕。元に戻す・やり直しでは history の配列が替わらず、スルー・換算・ボード解答の確定は result が違う
  const { history, historyIndex } = next.app;
  if (history !== prev.app.history && historyIndex === prev.app.historyIndex + 1) {
    const { result } = history[historyIndex];
    return result === 'correct' || result === 'wrong' ? result : null;
  }

  // ボード解答の採点中に付いた印。外したときと、元に戻して印ごと出し直したとき（置き場の番号が替わる）は鳴らさない
  const a = prev.buzz.board;
  const b = next.buzz.board;
  if (a && b && a.no === b.no && a.marks !== b.marks) {
    return Object.entries(b.marks).find(([id, mark]) => a.marks[id] !== mark)?.[1] ?? null;
  }
  return null;
}

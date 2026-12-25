import { X } from 'lucide-react';
import { useDialog } from '../lib/useDialog.js';
import { RULES } from '../rules/index.js';

const sections = [
  {
    title: 'タイトル',
    items: [
      '上のタイトルをクリックすると書き換えられます。',
    ],
  },
  {
    title: 'プレイヤー管理',
    items: [
      '「プレイヤーを追加」に名前を入れて足します。',
      'カード右上のアイコンで、ロック・優勝発表・削除ができます。',
      'カードをドラッグすると並び順を変えられます。',
      'ロックすると、そのプレイヤーのボタンを止められます。ほかの人の○で減点されるルール（阻止・サバイバル）では、ロック中でも点が変わります。',
      '🏆のアイコンを押すと、紙吹雪とともに優勝者の発表画面が出ます。',
    ],
  },
  {
    title: 'ルール',
    items: [
      '準備バー右端の「ルール」ボタンでルールを選び、勝ち抜け点などの数字を変えられます。',
      'ルールを変えると、全員の点数と操作履歴が最初に戻ります（プレイヤーとチームは残ります）。',
      '勝ち抜け・失格はボードが自動で決め、カードに「1抜け」「失格」の札が付きます。札の付いた人のボタンは止まります。',
      '問題の数を使うルール（Freeze10・m○n休・青天井・10hits Combo・ポイント換算・3 points ahead・AQL）では、ボードの上に「第n問」と「スルー」ボタンが出ます。誰も正解しなかった問題はスルーで次へ進めます。',
      '✕で休みになった人のカードには「休み あと○問」の札が付き、休みが明けるまでボタンが止まります。',
      'ポイント換算では、カードの「換算」ボタンでためた○を点に換えます。休み中でも換算できます。',
      '「得点順」ボタンで、勝ち抜けた順 → 成績の良い順 → 失格（後に落ちた人が上）に並び替えます（もう一度押すと元に戻ります）。',
    ],
  },
  {
    title: 'チーム戦（AQL）',
    items: [
      'ルールで「AQL」を選ぶと、プレイヤーの代わりにチームを作ります。「チームを追加」でチームを、「枠を追加」で枠を足します。',
      '枠の上限・1枠の人数の上限・勝利ポイント・問題数の上限はルール設定で変えられます。上限までなら、チームごとに枠の数や人数が違っても構いません。',
      '○✕は枠ごとに付けます。「人を追加」で同じ枠に人を足せます。名前はクリックすると変えられます。',
      'チームと枠の数を変えられるのは試合前だけです。試合中に変えるときは「スコアリセット」を押してください。',
    ],
  },
  {
    title: 'スマホ早押し',
    items: [
      '準備バーの「スマホ早押し」を押すと、参加者のスマホが早押しボタンになります。入れるとき・止めるときに、点数と履歴を引き継ぐか最初に戻すかを選べます。',
      '出てきた QR コードをスマホで読むと参加の画面が開きます。名前の一覧から自分を選びます。一覧に無い人は自分で名前を打って加わります。AQL ではチームを選んでから名前を選びます。',
      'ボードに届いた順が押した順です。2番目以降には1番から何秒遅れて届いたかが出ます。1番が決まったときと○✕を付けたときに、ボードから音が鳴ります。再読み込みした直後は「音を有効にする」を押してください。',
      '押した順はカードの名前のところに 1st・2nd… と出ます。答える番の人の○✕はカードで付けます。キーボードでも O で○、X で✕、S でスルー、R でリセットです。',
      '参加の画面で「司会」を選ぶと、そのスマホがリモコンになります。誰にでも○✕を付けられ、スルー・リセット・元に戻すも押せます。問題文と答えも見られます。司会は1台だけです。司会がいるときに選ぶと今の司会に交代を頼めて、リモコンで許可されると司会が移ります。',
      'ボード解答もできます。スマホの上の「答えを書く」に切り替えて打つと、カードに「答えを開く」が出ます。早押しと同時に使えます。AQL では使えません。',
      '「答えを開く」で1人ずつ、「全員の答えを開く」で一斉に表示します。1人でも開くと全員締め切りになり、早押しも止まります。早く開きすぎたときは「受け付けに戻す」を押してください。',
      '開いた答えに○✕を付けて「点数に入れて次へ」を押すと、まとめて1問分として入ります。付け間違えたときは「元に戻す」で採点の画面に戻れます。',
      '司会のスマホには、開く前の答えも一覧で出ます。一覧の「開く」で得点板に表示できます。',
      '誤答のあとは「次に押した人へか「1問1人まで」を選べます。リセットは押した順だけを消し、問題と点数はそのままです。',
      'どのスマホの押しも中継を通ってボードに届くので、届くまでの遅れは全員同じだけかかります。本番前に「接続テスト」を入れて全員に押してもらい、一覧で光るかを確かめます。',
      'ボードに「中継につながっていません」と出たら、直接つなぐ方式で動いています。このときは全員を同じ Wi-Fi にそろえてください。会場の Wi-Fi でつながらなければ、司会のスマホのテザリングに全員をつなぎます。',
      '押す人は15台、観戦の人は10台までです。観戦を選ぶと、点数と押した順をスマホで見られます。',
    ],
  },
  {
    title: 'ルールの一覧',
    items: RULES.map((r) => `【${r.name}】${r.description}`),
  },
  {
    title: '問題CSV インポート',
    items: [
      '「CSV インポート」ボタンからファイルを選択します。',
      'CSV の1行目は列の名前です。「問題文」と「解答」の2列が必要です。',
      '「No」「英語など」「別解」「もう1回」「誤答」「補足」の列があれば一緒に読み込みます。無くても空欄でも構いません。',
      '別解は「○：」、もう1回は「△：」、誤答は「×：」を付けて備考に表示します。',
      '以前の形式（No / Question / Answer / Note）の CSV もそのまま読み込めます。',
      '読み込むと問題の欄が出て、「次の問題」「前の問題」で切り替えられます。',
      '文字コードは UTF-8 にしてください（Excel なら「CSV UTF-8」で保存します）。',
    ],
  },
  {
    title: '操作履歴',
    items: [
      '画面右上の「元に戻す」で直前の○✕（+1・−1）・スルー・換算を取り消せます。ほかの人の点が一緒に変わった操作も、まとめて元に戻ります。',
      '「やり直し」で、取り消した操作をやり直せます。',
    ],
  },
  {
    title: '画面のコピー',
    items: [
      '画面右上の「画面をコピー」で、得点板を画像としてコピーします。ボタン類は写りません。チャットなどにそのまま貼り付けられます。',
    ],
  },
  {
    title: 'リセット・削除',
    items: [
      '画面右上の「スコアリセット」で全員の点数をルールの最初の値に戻します（プレイヤーとチームは残ります）。',
      '「全クリア」でプレイヤー・チーム・問題・履歴をすべて削除します。',
    ],
  },
  {
    title: '自動保存',
    items: [
      'データはこの端末のブラウザに自動で保存されます。ページを閉じても残ります。',
      '別のブラウザやシークレットモードからは見えません。',
    ],
  },
];

export default function HelpModal({ onClose }) {
  const dialogRef = useDialog(onClose);
  return (
    <div
      className="scrim-in fixed inset-0 z-50 flex items-center justify-center bg-black/60 px-4"
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="help-title"
        tabIndex={-1}
        className="dialog-in relative bg-panel border border-panel-edge rounded-2xl shadow-xl w-full max-w-xl max-h-[85vh] flex flex-col"
      >
        {/* ヘッダー */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-panel-edge">
          <h2 id="help-title" className="text-lg font-bold text-ink">使い方ガイド</h2>
          <button
            onClick={onClose}
            className="p-2 rounded-lg text-ink-dim hover:text-ink hover:bg-panel-edge transition-colors"
            aria-label="閉じる"
          >
            <X size={18} />
          </button>
        </div>

        {/* コンテンツ */}
        {/* キーボードでも読み進められるよう、スクロールする枠にフォーカスを置けるようにする */}
        <div tabIndex={0} role="region" aria-label="使い方の本文" className="overflow-y-auto px-6 py-5 space-y-5">
          {sections.map((section) => (
            <div key={section.title}>
              <h3 className="text-sm font-bold text-lamp mb-2">
                {section.title}
              </h3>
              <ul className="space-y-1.5">
                {section.items.map((item, i) => (
                  <li key={i} className="flex gap-2 text-sm text-ink leading-relaxed">
                    <span className="mt-1.5 w-1.5 h-1.5 rounded-full bg-ink-dim shrink-0" />
                    {item}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>

        {/* フッター */}
        <div className="px-6 py-4 border-t border-panel-edge flex justify-end">
          <button
            data-autofocus
            onClick={onClose}
            className="px-4 py-2 rounded-xl text-sm font-semibold bg-lamp text-stage hover:bg-lamp/85 transition-colors"
          >
            閉じる
          </button>
        </div>
      </div>
    </div>
  );
}

import i18n from 'i18next';
import { initReactI18next, useTranslation } from 'react-i18next';
import { ApiError } from './api';

const en = {
  app: 'Supplier Portal', signIn: 'Sign in', signOut: 'Sign out', email: 'Email', password: 'Password', demoUsers: 'Demo users (password demo1234)',
  rfqs: 'RFQs', invitations: 'Your invitations', suppliers: 'Suppliers', auditLog: 'Audit log', simulatedTime: 'Simulated time', move: 'Move clock forward',
  number: 'Number', title: 'Title', status: 'Status', deadline: 'Deadline', responses: 'Responses', part: 'Part', quantity: 'Quantity', currency: 'Currency',
  daysToRespond: 'Days to respond', newRfq: 'New RFQ', bidList: 'Bid list', addAll: 'Add all eligible', saveDraft: 'Save draft', submitApproval: 'Submit for approval',
  cancel: 'Cancel', approve: 'Approve', reject: 'Reject', send: 'Send to suppliers', reason: 'Reason', noRfqs: 'No RFQs yet.', noInvitations: 'No invitations yet.',
  approvedBy: 'Bid list approved by {{name}}', rejected: 'Sent back: {{reason}}', noDeadline: 'Set when sent', edit: 'Save bid list',
  comparison: 'Quote comparison', version: 'Version {{n}}', leadTime: 'Lead time (days)', confirm: 'Confirm figures', confirmed: 'Confirmed', accept: 'Keep', figuresAreIn: 'Figures are in {{currency}}',
  use: 'Use {{value}}', noQuotes: 'No quotes have arrived yet.', noResponse: 'No response yet', toReview: '{{count}} to review', ready: 'Ready to confirm',
  gridHint: 'Double-click a figure to correct it. The original stays on record.', was: 'was {{value}}', empty: 'empty',
  award: 'Award', share: 'Share %', recommend: 'Send for approval', awardPending: 'Recommended by {{name}}: {{reason}}', approveAward: 'Approve award', rejectAward: 'Reject award',
  awardNeeds: 'Confirm at least one quote to recommend an award.', shareSum: 'Shares add up to {{sum}}%. They must add up to 100%.',
  upload: 'Submit quote', uploadNew: 'Submit a new version', workbook: 'Cost breakdown (.xlsx)', note: 'Note', template: 'Download template', yourVersions: 'Your quote versions',
  closedForQuotes: 'This RFQ is closed for quotes.', youWon: 'You were awarded {{share}}% of this business.', notAwarded: 'This business went to another supplier.',
  received: 'Received {{date}}', flagged: 'Please check these figures. You can send a corrected version before the deadline.', allRead: 'All figures were read without doubts.', serviceWait: 'Received and safe. Reading will start shortly.',
  model: '3D part', loading: 'Loading model', modelFailed: 'The model could not be loaded.', retry: 'Try again', fit: 'Fit to view', explode: 'Explode', section: 'Section', measure: 'Measure', measuring: 'Measuring…',
  comments: 'Comments', noComments: 'No comments yet. Click the model to pin one.', newPin: 'New pin on {{mesh}}', removePin: 'Remove pin', writeComment: 'Write a comment', post: 'Post', thread: 'Thread with',
  visibleTo: 'Only {{name}} and the purchasing team see this thread.', visibleToYou: 'Only your company and the purchasing team see this thread.',
  state: 'State', country: 'Country', changeTo: 'Move to {{state}}', time: 'Time', who: 'Who', what: 'What', change: 'Change', verify: 'Check integrity',
  chainOk: 'Intact: {{count}} entries checked', chainBroken: 'Altered at entry {{n}}', back: 'Back to list', notifications: 'Notifications', details: 'Details', older: 'Older entries',
  statuses: { draft: 'Draft', pending_approval: 'Waiting for approval', approved: 'Approved', sent: 'Sent', open: 'Open', closed: 'Closed', award_pending: 'Award waiting for approval', awarded: 'Awarded', not_awarded: 'Not awarded',
    queued: 'Waiting to be read', processing: 'Being read', review: 'Read', failed: 'Could not be read', confirmed: 'Confirmed' },
  states: { Candidate: 'Candidate', Approved: 'Approved', Active: 'Active', Blocked: 'Blocked' },
  fields: { material: 'Material', process: 'Process', overhead: 'Overhead', tooling: 'Tooling', logistics: 'Logistics', margin: 'Margin', total: 'Total unit price', currency: 'Currency' },
  flags: { MISSING: 'Missing', TOTAL_MISMATCH: 'Does not add up', CURRENCY_MISMATCH: 'Wrong currency', CURRENCY_CONFLICT: 'Unclear currency', UNSURE_COLUMN: 'Unsure of column', AMBIGUOUS_NUMBER: 'Unclear number', NEGATIVE: 'Negative', DUPLICATE_ROW: 'Part listed twice' },
  kinds: { invited: 'New invitation', reminder: 'Closes within 24 hours', closed: 'Closed', awarded: 'You won business' },
  errors: {} as Record<string, string>,
};

const ja: typeof en = {
  app: 'サプライヤーポータル', signIn: 'サインイン', signOut: 'サインアウト', email: 'メール', password: 'パスワード', demoUsers: 'デモユーザー(パスワード demo1234)',
  rfqs: '見積依頼', invitations: '受信した見積依頼', suppliers: 'サプライヤー', auditLog: '監査ログ', simulatedTime: 'シミュレーション時刻', move: '時計を進める',
  number: '番号', title: '件名', status: '状況', deadline: '締切', responses: '回答', part: '部品', quantity: '数量', currency: '通貨',
  daysToRespond: '回答日数', newRfq: '新規見積依頼', bidList: '入札リスト', addAll: '対象をすべて追加', saveDraft: '下書き保存', submitApproval: '承認を申請',
  cancel: 'キャンセル', approve: '承認', reject: '差し戻し', send: 'サプライヤーへ送信', reason: '理由', noRfqs: '見積依頼はまだありません。', noInvitations: '見積依頼はまだ届いていません。',
  approvedBy: '入札リスト承認者: {{name}}', rejected: '差し戻し: {{reason}}', noDeadline: '送信時に設定', edit: '入札リストを保存',
  comparison: '見積比較', version: '第{{n}}版', leadTime: 'リードタイム(日)', confirm: '数値を確定', confirmed: '確定済み', accept: 'そのまま', figuresAreIn: '数値は {{currency}} 建て',
  use: '{{value}} を使用', noQuotes: '見積はまだ届いていません。', noResponse: '未回答', toReview: '要確認 {{count}} 件', ready: '確定できます',
  gridHint: '数値をダブルクリックすると修正できます。元の値も保存されます。', was: '元の値 {{value}}', empty: '空欄',
  award: '発注先決定', share: '配分 %', recommend: '承認を申請', awardPending: '{{name}} の推薦: {{reason}}', approveAward: '発注を承認', rejectAward: '発注を差し戻し',
  awardNeeds: '推薦するには、少なくとも 1 件の見積を確定してください。', shareSum: '配分の合計は {{sum}}% です。100% にしてください。',
  upload: '見積を提出', uploadNew: '新しい版を提出', workbook: '原価内訳 (.xlsx)', note: '備考', template: 'テンプレートをダウンロード', yourVersions: '提出した見積',
  closedForQuotes: 'この見積依頼は締め切られました。', youWon: '{{share}}% を受注しました。', notAwarded: '今回は他社に決定しました。',
  received: '受付 {{date}}', flagged: '次の数値をご確認ください。締切前であれば修正版を提出できます。', allRead: 'すべての数値を問題なく読み取りました。', serviceWait: '受け付けました。まもなく読み取りを開始します。',
  model: '3D 部品', loading: 'モデルを読み込み中', modelFailed: 'モデルを読み込めませんでした。', retry: '再試行', fit: '全体表示', explode: '分解', section: '断面', measure: '計測', measuring: '計測中…',
  comments: 'コメント', noComments: 'コメントはまだありません。モデルをクリックするとピンを置けます。', newPin: '{{mesh}} に新しいピン', removePin: 'ピンを削除', writeComment: 'コメントを入力', post: '投稿', thread: '相手',
  visibleTo: 'このスレッドは {{name}} と購買チームだけが閲覧できます。', visibleToYou: 'このスレッドは貴社と購買チームだけが閲覧できます。',
  state: '状態', country: '国', changeTo: '{{state}}へ変更', time: '時刻', who: '実行者', what: '操作', change: '変更', verify: '整合性を確認',
  chainOk: '正常: {{count}} 件を確認', chainBroken: '{{n}} 件目に改変あり', back: '一覧へ戻る', notifications: 'お知らせ', details: '詳細', older: '以前の記録',
  statuses: { draft: '下書き', pending_approval: '承認待ち', approved: '承認済み', sent: '送信済み', open: '受付中', closed: '締切済み', award_pending: '発注承認待ち', awarded: '決定', not_awarded: '不採用',
    queued: '読み取り待ち', processing: '読み取り中', review: '読み取り済み', failed: '読み取り不可', confirmed: '確定済み' },
  states: { Candidate: '候補', Approved: '承認済み', Active: '取引中', Blocked: '停止' },
  fields: { material: '材料費', process: '加工費', overhead: '間接費', tooling: '型費', logistics: '物流費', margin: '利益', total: '単価合計', currency: '通貨' },
  flags: { MISSING: '未記入', TOTAL_MISMATCH: '合計不一致', CURRENCY_MISMATCH: '通貨相違', CURRENCY_CONFLICT: '通貨不明確', UNSURE_COLUMN: '列の判定が不確実', AMBIGUOUS_NUMBER: '数値が不明確', NEGATIVE: '負の値', DUPLICATE_ROW: '部品の重複' },
  kinds: { invited: '新しい見積依頼', reminder: '締切まで 24 時間以内', closed: '締切', awarded: '受注決定' },
  errors: {
    BAD_CREDENTIALS: 'メールまたはパスワードが違います。', SUBMISSIONS_CLOSED: 'この見積依頼は締め切られました。', NOT_A_WORKBOOK: '.xlsx ファイルをアップロードしてください。',
    SUPPLIER_NOT_ELIGIBLE: '入札リストに追加できるのは、承認済みまたは取引中のサプライヤーだけです。', OPEN_ISSUES: '未確認の項目があります。', SUPPLIER_BLOCKED: '貴社は取引停止中です。購買チームにご連絡ください。', NOT_FOUND: '見つかりません。',
  },
};

void i18n.use(initReactI18next).init({
  resources: { en: { translation: en }, ja: { translation: ja } },
  lng: localStorage.getItem('lang') ?? 'en', fallbackLng: 'en', interpolation: { escapeValue: false },
});
i18n.on('languageChanged', (lang) => { localStorage.setItem('lang', lang); document.documentElement.lang = lang; });
document.documentElement.lang = i18n.language;

/** Translation plus dates, numbers and money in the reader's own format. */
export function useText() {
  const { t, i18n: { language } } = useTranslation();
  const locale = language === 'ja' ? 'ja-JP' : 'en-GB';
  return {
    t, language,
    date: (value: string | Date) => new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value)),
    number: (value: number) => new Intl.NumberFormat(locale).format(value),
    money: (value: number, currency: string) => new Intl.NumberFormat(locale, { style: 'currency', currency, minimumFractionDigits: 2 }).format(value),
    error: (e: unknown) => (e instanceof ApiError ? t(`errors.${e.code}`, { defaultValue: e.message }) : String(e)),
  };
}
export default i18n;

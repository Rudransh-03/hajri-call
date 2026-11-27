/**
 * AGREED INTERFACE: data-testid values shared by the UI (agent C) and the smoke tests (agent E).
 * C renders `data-testid={TID.x}`; E selects `page.getByTestId(TID.x)`.
 */
export const TID = {
  // `/`
  providerPanel: 'provider-panel', // container
  providerRow: (id: string) => `provider-${id}`, // one row per ProviderStatus.id; contains its message text
  startCallLink: 'start-call', // link/button to /call

  // `/call`
  workerSelect: 'worker-select', // <select>, option value = workerId (Ramesh Kumar listed first)
  weekSelect: 'week-select', // <select> 'current' | 'previous'
  startWeekly: 'start-weekly', // "Call as existing worker"
  phoneInput: 'phone-input', // number for the missed-call (onboarding) path
  startMissedCall: 'start-missed-call',
  transcript: 'transcript', // container of bubbles
  bubbleSystem: 'bubble-system', // each spoken prompt; data-prompt-key attribute = PromptOut.key
  bubbleUser: 'bubble-user', // each user turn
  sttBadge: 'stt-badge', // inside each user bubble: 'Wispr' | 'Sarvam' | 'Browser' | 'Typed' | 'Keypad' | 'Twilio'
  typedInput: 'typed-input', // <input> always visible while the call is live
  typedSend: 'typed-send',
  choice: (value: string) => `choice-${value}`, // quick-reply buttons from TurnResponse.choices
  silenceButton: 'silence-button', // sends { silence: true } (E25 testing)
  micButton: 'mic-button', // push-to-talk
  callStatus: 'call-status', // text: 'idle' | 'live' | 'ended'
  progressDays: 'progress-days', // text content is the counted-days integer, e.g. '90'
  effectLog: 'effect-log', // list of applied effect messages
  declarationCode: 'declaration-code', // shown when a code is issued; text = the 6-char code

  // `/dashboard`
  workersTable: 'workers-table',
  workerRow: (id: string) => `worker-row-${id}`,
  flagsList: 'flags-list',

  // `/call` extras
  declarationLink: 'declaration-link', // link to /declaration/<code> next to the issued code
  startContractorCall: 'start-contractor-call', // simulator: call a contractor (flow 'contractor')

  // `/csc`
  cscInput: 'csc-code-input',
  cscSubmit: 'csc-submit',
  cscError: 'csc-error', // shows 'code galat ya purana hai'

  // `/declaration/[code]`
  declarationPage: 'declaration-page',
  declarationTotal: 'declaration-total', // text = counted days integer
  declarationQr: 'declaration-qr',
  printButton: 'print-button',

  // `/verify/[code]`
  verifyPage: 'verify-page',
  verifyHash: 'verify-hash',
  verifyWeeks: 'verify-weeks',
} as const;

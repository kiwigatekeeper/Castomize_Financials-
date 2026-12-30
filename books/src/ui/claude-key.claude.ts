import { claudeSettings } from '../store/claude-settings.claude';
import { card, note } from './components';
import { h } from './dom';

/** Takes the place of the API key card: here Claude reads on the person's own plan. */
export function claudeKeyCard(_changed: () => void, _opts: { compact?: boolean } = {}): HTMLElement {
  return card('Read PDFs and photos with Claude',
    claudeSettings().key
      ? h('p', null, 'Ready. Reading uses your Claude plan, so there is no API key and no separate bill.')
      : note('Claude cannot be reached from this view. Open this page on claude.ai while signed in.', 'warn'),
    h('ul', { class: 'small-print key-facts' },
      h('li', null, 'The first time, Claude asks for your permission.'),
      h('li', null, 'Each read counts towards the usage limits of your plan. A long scanned statement uses more than a receipt.'),
      h('li', null, 'Only the file you choose is read, with your company’s name, when you press a button that says so. To match its payments, the names of your Monthly tracker lines are given too. The figures saved here are not part of what is sent.')));
}

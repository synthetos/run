import { expect, it, vi } from 'vitest';
import { offerInstall } from '../src/pages/safety/installOffer.ts';

function setup() {
  const events = new EventTarget();
  const mode = Object.assign(new EventTarget(), { matches: false });
  const button = new EventTarget();
  const item = { hidden: true };
  offerInstall(events, mode, button, item);
  const offer = () => {
    const event = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), { prompt: vi.fn(async () => {}) });
    events.dispatchEvent(event);
    return event;
  };
  return { item, button, events, mode, offer };
}

it('offers install only for an available prompt and consumes it once', () => {
  const { item, button, offer } = setup();
  expect(item.hidden).toBe(true);
  const event = offer();
  expect(event.defaultPrevented).toBe(true);
  expect(item.hidden).toBe(false);
  button.dispatchEvent(new Event('click'));
  button.dispatchEvent(new Event('click'));
  expect(event.prompt).toHaveBeenCalledOnce();
  expect(item.hidden).toBe(true);
});

it('stays hidden in the app and retires an offer on install or standalone mode', () => {
  const { item, events, mode, offer } = setup();
  offer();
  events.dispatchEvent(new Event('appinstalled'));
  expect(item.hidden).toBe(true);
  offer();
  mode.matches = true;
  mode.dispatchEvent(new Event('change'));
  expect(item.hidden).toBe(true);
  expect(offer().defaultPrevented).toBe(false);
  expect(item.hidden).toBe(true);
});

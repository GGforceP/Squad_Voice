import { call, NativeError, subscribe } from './native';
import type { Workspace } from './native';
import { prepareChatImage } from './imageUpload';
import { notificationPlaysForLab } from './notifications';

type UpdateMode = 'optional-update' | 'forced-update' | 'immediate-update' | 'required-exit' | 'update-reopened';
type Input = { number: number; mode: 'normal' | 'full' | 'config' | 'persist' | 'resume' | 'signed-out' | UpdateMode; endpoint: string; username: string; password: string; expectMusic: boolean; accountEndpoints?: boolean; releaseVersion: string };
type TrackReport = { music: boolean; packets: number; bytes: number; energy: number; attached: boolean; muted: boolean };
type Stats = {
  status: string; users: number; mic: boolean; tracks: TrackReport[]; sharing: boolean;
  microphone?: { noiseSuppression?: boolean; echoCancellation?: boolean; autoGainControl?: boolean; maxBitrate?: number; enhancedNoiseSuppression?: boolean };
};
const lab = window as Window & { squadVoiceLab?: (input: Input) => void; squadVoiceStats?: () => Promise<Stats> };
const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const get = <T extends HTMLElement = HTMLElement>(id: string) => document.querySelector<T>('[data-testid="' + id + '"]');
async function until<T>(fn: () => T | Promise<T>, ms = 24000): Promise<NonNullable<T>> {
  const start = Date.now();
  while (Date.now() - start < ms) {
    const value = await fn();
    if (value) return value as NonNullable<T>;
    await delay(170);
  }
  throw new Error('condition timeout');
}
async function click(id: string) {
  const element = await until(() => {
    const target = get<HTMLButtonElement>(id);
    return target && !target.disabled ? target : null;
  });
  element.click();
}
function fill(id: string, text: string) {
  const input = get<HTMLInputElement | HTMLTextAreaElement>(id);
  if (!input) throw new Error('field missing');
  const prototype = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(prototype, 'value')!.set!.call(input, text);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}
function closeModal() { document.querySelector<HTMLButtonElement>('dialog[open] button[aria-label="关闭"]')?.click(); }
const stats = () => lab.squadVoiceStats!();
const capture = async (name: string) => { await delay(280); return call('qa.capture', { name }); };

async function expectForbidden(operation: () => Promise<unknown>, code: string) {
  try { await operation(); }
  catch (error) { if (error instanceof NativeError && error.code === code) return; throw error; }
  throw new Error('request unexpectedly succeeded');
}

function pickImage(image: File) {
  const file = get<HTMLInputElement>('chat-file')!;
  const transfer = new DataTransfer();
  transfer.items.add(image);
  file.files = transfer.files;
  file.dispatchEvent(new Event('change', { bubbles: true }));
}

function previewFits(viewport: HTMLElement) {
  const image = viewport.querySelector('img');
  if (!image?.naturalWidth || Number(viewport.dataset.zoom) !== 1) return false;
  const picture = image.getBoundingClientRect();
  const windowBox = get('photo-preview')!.getBoundingClientRect();
  const stage = viewport.getBoundingClientRect();
  const { clientWidth, clientHeight } = document.documentElement;
  return Math.min(windowBox.top, windowBox.left, clientWidth - windowBox.right, clientHeight - windowBox.bottom) >= 21 &&
    Math.min(windowBox.top + clientHeight - windowBox.bottom, windowBox.left + clientWidth - windowBox.right) < 47 &&
    Math.abs(picture.width - stage.width) < 2 && Math.abs(picture.height - stage.height) < 2 &&
    Math.abs(picture.width / picture.height - image.naturalWidth / image.naturalHeight) < 0.02;
}

async function draftAndDropQA(image: File) {
  const composer = document.querySelector<HTMLElement>('.chat-composer')!;
  const compactHeight = composer.clientHeight;
  pickImage(image);
  await until(() => get<HTMLImageElement>('chat-draft-image')?.naturalWidth === 512);
  if (composer.clientHeight < compactHeight + 80) throw new Error('the composer did not expand for its image thumbnail');
  await click('chat-remove-draft');
  await until(() => !get('chat-draft-image'));
  const rail = document.querySelector('.rail')!;
  const transfer = new DataTransfer();
  transfer.items.add(image);
  const drag = (target: Element, type: string) => target.dispatchEvent(new DragEvent(type, { dataTransfer: transfer, bubbles: true, cancelable: true }));
  drag(rail, 'dragenter');
  const overlay = await until(() => get('chat-drop-overlay'));
  if (overlay.querySelectorAll('svg').length !== 1 || !overlay.textContent?.includes('松开添加图片'))
    throw new Error('the whole-window drop hint is wrong');
  drag(rail, 'dragleave');
  await until(() => !get('chat-drop-overlay'));
  const roster = document.querySelector('.roster')!;
  drag(roster, 'dragenter');
  await until(() => get('chat-drop-overlay'));
  drag(roster, 'drop');
  await until(() => !get('chat-drop-overlay') && get<HTMLImageElement>('chat-draft-image')?.naturalWidth === 512);
  await capture('draft-image.png');
}

async function workspaceControlsQA() {
  const rail = document.querySelector<HTMLElement>('.rail')!;
  const channels = document.querySelector<HTMLElement>('.channels')!;
  const room = document.querySelector<HTMLElement>('.room')!;
  const members = document.querySelector<HTMLElement>('.roster')!;
  const settings = get('settings-open');
  if (settings?.parentElement !== rail || settings.previousElementSibling?.getAttribute('aria-label') !== '使用说明' ||
      channels.querySelector('[data-testid="settings-open"],[data-testid="logout"]')) {
    throw new Error('settings or sign-out is in the wrong column');
  }
  const railWidth = rail.clientWidth;
  const originalChannels = channels.clientWidth;
  const originalMembers = members.clientWidth;
  const originalRoom = room.clientWidth;
  const drag = (pane: string, delta: number) => {
    const divider = get('resize-' + pane)!;
    const { left, top, width } = divider.getBoundingClientRect();
    const x = left + width / 2, y = top + 96;
    if (document.elementFromPoint(x, y) !== divider)
      throw new Error('the ' + pane + ' divider does not receive pointer input');
    divider.setPointerCapture = () => {}; // The test dispatches DOM events without a system pointer.
    for (const [type, offset] of [['pointerdown', 0], ['pointermove', delta], ['pointerup', delta]] as const) {
      divider.dispatchEvent(new PointerEvent(type, { pointerId: 1, button: 0, clientX: x + offset, clientY: y, bubbles: true }));
    }
  };
  drag('channels', 48);
  await until(() => channels.clientWidth === originalChannels + 48, 3000).catch(() => {
    throw new Error('the channel divider changed the width from ' + originalChannels + ' to ' + channels.clientWidth);
  });
  drag('members', -36);
  await until(() => members.clientWidth === originalMembers + 36, 3000).catch(() => {
    throw new Error('the member divider changed the width from ' + originalMembers + ' to ' + members.clientWidth);
  });
  if (room.clientWidth !== originalRoom - 84 || rail.clientWidth !== railWidth)
    throw new Error('dragging a divider did not redistribute chat width');
  drag('members', 36);
  drag('channels', -48);
  await until(() => channels.clientWidth === originalChannels && members.clientWidth === originalMembers);
}

async function microphoneNoticeQA() {
  const media = navigator.mediaDevices;
  const original = Object.getOwnPropertyDescriptor(media, 'enumerateDevices');
  const devices = await media.enumerateDevices();
  const microphone = devices.find(device => device.kind === 'audioinput');
  if (!microphone) throw new Error('the desktop fixture has no synthetic input device');
  let connected = false;
  Object.defineProperty(media, 'enumerateDevices', { configurable: true, value: async () =>
    connected ? devices : devices.filter(device => device.kind !== 'audioinput') });
  const changed = () => media.dispatchEvent(new Event('devicechange'));
  try {
    changed();
    await until(() => get('microphone-notice'), 5000).catch(() => { throw new Error('the missing microphone notice did not appear'); });
    connected = true;
    changed();
    await until(() => !get('microphone-notice'), 5000).catch(() => { throw new Error('the missing microphone notice remained after reconnect'); });
    connected = false;
    changed();
    await until(() => get('microphone-notice'), 5000).catch(() => { throw new Error('the missing microphone notice did not return after unplug'); });
  } finally {
    if (original) Object.defineProperty(media, 'enumerateDevices', original);
    else Reflect.deleteProperty(media, 'enumerateDevices');
    changed();
  }
  await until(() => !get('microphone-notice'), 5000).catch(() => { throw new Error('the notice did not clear after real enumeration was restored'); });
}

async function animatedImageQA() {
  const frames = Uint8Array.from(atob('R0lGODlhBQAHAIEAAP8AAAAAAAAAAAAAACH/C05FVFNDQVBFMi4wAwEBAAAh+QQADAAAACwAAAAABQAHAAAIDAABCBxIsKDBgwcDAgAh+QQBEgABACwAAAAABQAHAIEAAP8AAAAAAAAAAAAIDAABCBxIsKDBgwcDAgA7'),
    value => value.charCodeAt(0));
  const blocks = 20500;
  const comment = new Uint8Array(256 * blocks + 3);
  comment.set([0x21, 0xfe]);
  for (let offset = 2; offset < comment.length - 1; offset += 256) comment[offset] = 255;
  const original = new File([frames.subarray(0, -1), comment, frames.subarray(-1)], 'animated.gif', { type: 'image/gif' });
  const encoded = await prepareChatImage(original, new AbortController().signal);
  const Decoder = (window as Window & { ImageDecoder: new(options: { data: ArrayBuffer; type: string }) => {
    tracks: { ready: Promise<void>; selectedTrack: { frameCount: number; repetitionCount: number } };
    decode(options: { frameIndex: number }): Promise<{ image: VideoFrame }>;
    close(): void;
  } }).ImageDecoder;
  const decoder = new Decoder({ data: await encoded.arrayBuffer(), type: encoded.type });
  try {
    await decoder.tracks.ready;
    if (encoded.type !== 'image/webp' || decoder.tracks.selectedTrack.frameCount !== 2 ||
        decoder.tracks.selectedTrack.repetitionCount !== 1) throw new Error('animation did not retain frames and loop count');
    const rendered = await decoder.decode({ frameIndex: 1 });
    const duration = rendered.image.duration;
    rendered.image.close();
    if (duration !== 180000) throw new Error('animation frame duration changed');
  } finally { decoder.close(); }
  pickImage(encoded);
  fill('chat-text', '动图验证');
  await click('chat-send');
  const row = await until(() => [...document.querySelectorAll<HTMLElement>('.chat-row')].find(line => line.textContent?.includes('动图验证')));
  await until(() => row.querySelector<HTMLImageElement>('img')?.naturalWidth === 5);
  row.querySelector<HTMLButtonElement>('[data-testid="chat-delete"]')?.click();
  await click('confirm-message-delete');
  await until(() => !get('chat-history')?.textContent?.includes('动图验证'));
}

async function portraitPreviewQA() {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 1440;
  const painter = canvas.getContext('2d')!;
  painter.fillStyle = '#25796f';
  painter.fillRect(32, 32, 448, 1376);
  const portrait = await new Promise<Blob>(resolve => canvas.toBlob(blob => resolve(blob!), 'image/png'));
  pickImage(new File([portrait], 'portrait.png', { type: 'image/png' }));
  fill('chat-text', '竖图尺寸验证');
  await click('chat-send');
  const row = await until(() => [...document.querySelectorAll<HTMLElement>('.chat-row')].find(line => line.textContent?.includes('竖图尺寸验证')));
  const picture = await until(() => {
    const image = row.querySelector('img');
    return image?.naturalHeight === canvas.height ? image : null;
  });
  const image = await call<{ data: string }>('chat.image', { channelId: 'voice-lobby', id: Number(row.dataset.messageId) });
  const received = atob(image.data);
  const original = new Uint8Array(await portrait.arrayBuffer());
  if (received.length !== original.length || !original.every((byte, index) => byte === received.charCodeAt(index))) {
    throw new Error('the image under the upload limit changed');
  }
  picture.closest('button')?.click();
  const viewport = await until(() => {
    const stage = get('photo-viewport');
    return stage?.querySelector('img')?.naturalHeight === canvas.height ? stage : null;
  });
  await until(() => previewFits(viewport));
  const initialHeight = viewport.clientHeight;
  try {
    await call('qa.resize', { small: true });
    await until(() => viewport.clientHeight < initialHeight - 100 && previewFits(viewport));
  } finally {
    await call('qa.resize', { small: false });
  }
  await until(() => viewport.clientHeight === initialHeight && previewFits(viewport));
  await click('photo-download');
  await until(() => !get<HTMLButtonElement>('photo-download')?.disabled);
  if (document.querySelector('.photo-error')) throw new Error('native image download failed');
  await click('photo-close');
  row.querySelector<HTMLButtonElement>('[data-testid="chat-delete"]')?.click();
  await click('confirm-message-delete');
  await until(() => !get('chat-history')?.textContent?.includes('竖图尺寸验证'));
}

async function chatQA(number: number) {
  if (number === 1) {
    await until(() => get('chat-history')?.textContent?.includes('历史消息 24'));
    if (get('chat-history')?.textContent?.includes('历史消息 01')) throw new Error('initial history was not paged');
    const history = get('chat-history')!;
    const initialCount = history.querySelectorAll('[data-testid="chat-row"]').length;
    history.scrollTop = 0;
    history.dispatchEvent(new WheelEvent('wheel', { deltaY: -80, bubbles: true }));
    await until(() => history.querySelectorAll('[data-testid="chat-row"]').length > initialCount);
    const canvas = document.createElement('canvas');
    canvas.width = 512; canvas.height = 288;
    const painter = canvas.getContext('2d')!;
    painter.fillStyle = '#3d469d'; painter.fillRect(0, 0, 512, 288);
    painter.fillStyle = '#fff'; painter.font = 'bold 36px Segoe UI'; painter.textAlign = 'center';
    painter.fillText('Squad Voice', 256, 138);
    painter.font = '20px Segoe UI'; painter.fillText('频道图片验证', 256, 180);
    const image = await new Promise<Blob>(resolve => canvas.toBlob(blob => resolve(blob!), 'image/jpeg', 0.95));
    const appSegment = new Uint8Array(65537);
    appSegment.set([255, 0xed, 255, 255]);
    const oversized = new File([image.slice(0, 2), ...Array<Uint8Array<ArrayBuffer>>(81).fill(appSegment), image.slice(2)],
      'over-limit-original.jpg', { type: 'image/jpeg' });
    await draftAndDropQA(oversized);
    fill('chat-text', '图片验证 🎮');
    await click('chat-send');
    const uploaded = await until(() => [...document.querySelectorAll<HTMLElement>('.chat-row')].find(row => row.textContent?.includes('图片验证 🎮')));
    const picture = await until(() => {
      const image = uploaded.querySelector<HTMLImageElement>('img');
      return image?.naturalWidth === 512 ? image : null;
    });
    if (!picture.src.startsWith('blob:') || !uploaded.classList.contains('own') || !uploaded.querySelector('[data-testid="chat-copy"]')) {
      throw new Error('self message layout or copy action is missing');
    }
    picture.closest('button')?.click();
    await until(() => get<HTMLDialogElement>('photo-preview')?.open && get('photo-preview')?.querySelector('img')?.naturalWidth === 512);
    const viewport = get('photo-viewport')!;
    await until(() => previewFits(viewport) && (viewport.querySelector('img')?.clientWidth ?? 0) > 512);
    const initial = viewport.getBoundingClientRect();
    if (Math.abs(initial.width / initial.height - 512 / 288) > 0.02 || !get('photo-download'))
      throw new Error('image viewport aspect ratio or download action is wrong');
    viewport.dispatchEvent(new WheelEvent('wheel', { deltaY: -430, clientX: initial.left + initial.width / 2,
      clientY: initial.top + initial.height / 2, bubbles: true, cancelable: true }));
    await until(() => Number(viewport.dataset.zoom) > 1.5);
    const before = viewport.querySelector('img')?.style.transform;
    viewport.setPointerCapture = () => {}; // Synthetic pointer events have no system pointer capture.
    viewport.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 1, button: 0, clientX: 300, clientY: 200, bubbles: true }));
    viewport.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, clientX: 337, clientY: 218, bubbles: true }));
    await until(() => viewport.querySelector('img')?.style.transform !== before);
    viewport.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1, clientX: 337, clientY: 218, bubbles: true }));
    const reset = await until(() => get('photo-preview')!.querySelector<HTMLButtonElement>('[aria-label="还原预览尺寸"]'));
    reset.click();
    await until(() => previewFits(viewport));
    await capture('image-preview.png');
    await click('photo-close');
    const own = uploaded.getBoundingClientRect();
    const emptyEdge = document.elementFromPoint(own.left + 14, own.top + 12);
    if (emptyEdge !== uploaded) throw new Error('the blank side of a message is not part of the row');
    const action = uploaded.querySelector<HTMLButtonElement>('[data-testid="chat-copy"]')!;
    const background = getComputedStyle(uploaded).backgroundColor;
    action.focus({ preventScroll: true });
    if (getComputedStyle(uploaded).backgroundColor === background)
      throw new Error('the focused message row has no highlight');
    action.blur();
    await capture('chat.png');
    await until(() => get('chat-history')?.textContent?.includes('已收到图片'));
    uploaded.querySelector<HTMLButtonElement>('[data-testid="chat-delete"]')?.click();
    await click('confirm-message-delete');
    await until(() => !get('chat-history')?.textContent?.includes('图片验证 🎮'));
    await animatedImageQA();
    await portraitPreviewQA();
    const cacheShortcut = await until(() => get<HTMLButtonElement>('cache-open'));
    const help = cacheShortcut.closest('.rail')?.querySelector('[aria-label="使用说明"]')?.getBoundingClientRect();
    const shortcutBounds = cacheShortcut.getBoundingClientRect();
    if (!help || shortcutBounds.bottom >= help.top || Math.abs(shortcutBounds.x + shortcutBounds.width / 2 - help.x - help.width / 2) > 1) {
      throw new Error('cache shortcut is not aligned above the help button');
    }
    const tooltip = document.getElementById(cacheShortcut.getAttribute('aria-describedby') ?? '');
    if (!tooltip || getComputedStyle(tooltip).visibility !== 'hidden') throw new Error('cache tooltip is normally visible');
    cacheShortcut.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, relatedTarget: document.body }));
    await until(() => tooltip.textContent?.includes('聊天缓存') && getComputedStyle(tooltip).visibility === 'visible');
    if (get('cache-settings')) throw new Error('showing cache usage opened the cache dialog');
    await capture('cache-shortcut.png');
    cacheShortcut.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: document.body }));
    await until(() => getComputedStyle(tooltip).visibility === 'hidden');
    await click('cache-open');
    await until(() => get<HTMLInputElement>('cache-encrypted')?.checked);
    await capture('cache-settings.png');
    closeModal();
  } else if (number === 2) {
    const photographed = await until(() => [...document.querySelectorAll<HTMLElement>('.chat-row')].find(row => row.textContent?.includes('图片验证 🎮')));
    await until(() => photographed.querySelector<HTMLImageElement>('img')?.naturalWidth === 512);
    const id = Number(photographed.dataset.messageId);
    const page = await call<{ messages: Array<{ id: number; image?: string; imageSize?: number }> }>(
      'chat.history', { channelId: 'voice-lobby', limit: 10 });
    const media = page.messages.find(row => row.id === id);
    if (media?.image !== 'image/jpeg' || !media.imageSize || media.imageSize > 5 * 1024 * 1024 || photographed.classList.contains('own'))
      throw new Error('compressed image type, size or incoming message alignment is wrong');
    await expectForbidden(() => call('chat.delete', { channelId: 'voice-lobby', id }), 'admin_required');
    fill('chat-text', '已收到图片');
    await click('chat-send');
    await until(() => !get('chat-history')?.textContent?.includes('图片验证 🎮'));
  }
}

async function privateChatQA(number: number) {
  const otherName = number === 1 ? '阿澈' : '星野';
  const member = await until(async () => (await call<Workspace>('workspace.state')).people?.find(person => person.name === otherName));
  await click('dm-home');
  await click('contact-' + member.id);
  await until(() => get('workspace-caption')?.textContent?.includes(otherName));
  if (get('workspace-caption')?.textContent?.includes(number === 1 ? '星野' : '阿澈')) throw new Error('private caption displays the local user');
  if (number === 2) await until(() => get('chat-history')?.textContent?.includes('私信实装验证'));
  fill('chat-text', number === 1 ? '私信实装验证' : '私信已收到');
  await click('chat-send');
  await until(() => get('chat-history')?.textContent?.includes('私信已收到'));
  await until(() => notificationPlaysForLab('private-message') > 0);
  if (notificationPlaysForLab('private-message') !== 1)
    throw new Error('each client should hear only its incoming private message');
  if (number === 1) await capture('direct-message.png');
  await click('group-default');
  await until(() => get('workspace-caption')?.textContent?.includes('开黑大厅') && get('chat-history') &&
    !get('chat-history')?.textContent?.includes('私信实装验证'));
  if ((await stats()).status !== 'connected') throw new Error('switching to private messages disconnected voice');
}

async function moderateQA(number: number) {
  const lobby = 'voice-lobby';
  const controlSelf = (action: string) => call('member.control', { channelId: lobby, targetId: '', action, enabled: false });
  if (number === 1) {
    await until(() => get('roster-self')?.querySelector('[data-testid="role-owner"]'));
    if (!document.querySelector('.channels .user-profile') || document.querySelector('.roster .user-profile, .room .stage'))
      throw new Error('four-column workspace placement is wrong');
    await capture('workspace-layout.png');

    const peer = (name: string) => [...document.querySelectorAll<HTMLElement>('[data-testid="roster-peer"]')].find(row => row.textContent?.includes(name));
    async function action(name: string, action: string) {
      const row = await until(() => peer(name));
      row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 1000, clientY: 190, button: 2 }));
      await click('member-action-' + action);
      await until(() => !get('member-menu'));
    }
    await action('阿澈', 'channel-admin');
    await until(() => peer('阿澈')?.querySelector('[data-testid="role-channel"]'));
    await action('凌风', 'recursive-admin');
    await until(() => peer('凌风')?.querySelector('[data-testid="role-recursive"]'));
    peer('阿澈')?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 1000, clientY: 190, button: 2 }));
    await until(() => get('member-menu'));
    await capture('member-actions.png');
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    for (const type of ['mic', 'listen', 'chat']) await action('阿澈', type);
    await delay(5500);
    for (const type of ['mic', 'listen', 'chat']) await action('阿澈', type);
    await until(() => peer('阿澈')?.textContent?.includes('麦克风开启'));
  } else if (number === 2) {
    await until(() => get('roster-self')?.querySelector('[data-testid="role-channel"]'));
    await until(() => get('rule-chat') && get('rule-listen') && get('rule-mic'));
    await until(async () => {
      const current = await stats();
      return !current.mic && current.tracks.every(track => track.muted);
    });
    for (const type of ['mic', 'listen', 'chat']) await expectForbidden(() => controlSelf(type), 'restriction_locked');
    if (!get<HTMLTextAreaElement>('chat-text')?.disabled) throw new Error('chat composer remained writable');
    await expectForbidden(() => call('chat.send', { channelId: lobby, nonce: 'qa-cannot-send-while-muted', text: '禁言测试' }), 'chat_restricted');
    await until(() => !get('room-restrictions'));
    await click('mic');
    await until(async () => (await stats()).mic);
  }
}

function rmsAt(samples: number[], frequency: number) {
  let re = 0, im = 0;
  const step = 2 * Math.PI * frequency / 44100;
  for (let i = 0; i < samples.length; i++) {
    re += samples[i] * Math.cos(step * i); im += samples[i] * Math.sin(step * i);
  }
  return 2 * Math.hypot(re, im) / samples.length;
}
function accompanimentLevel() {
  const workspace = get('workspace');
  return workspace ? Number(workspace.style.getPropertyValue('--music-mid')) : 0;
}
async function accompanimentSpectrumQA() {
  const textarea = await until(() => get<HTMLTextAreaElement>('chat-text'));
  const spectrum = await until(() => get('accompaniment-spectrum'));
  const entry = textarea.closest('.chat-entry')!;
  const composer = textarea.form!;
  const opacity = (element: Element) => Number(getComputedStyle(element).opacity);
  const pointer = (x: number, y: number) => call('qa.mouse-move', { x: Math.round(x), y: Math.round(y) });
  textarea.blur();
  await pointer(4, 4);
  await until(() => opacity(spectrum) > .98 && opacity(entry) < .02 && accompanimentLevel() > .2, 7500);
  const glow = spectrum.querySelector('.spectrum-mid')!;
  const heights: number[] = [];
  for (let i = 0; i < 20; i++) {
    heights.push(new DOMMatrixReadOnly(getComputedStyle(glow).transform).d);
    await delay(35);
  }
  if (Math.max(...heights) - Math.min(...heights) < .09)
    throw new Error('accompaniment spectrum did not follow the test tone amplitude');
  const area = spectrum.getBoundingClientRect();
  const panelStyle = getComputedStyle(spectrum);
  const room = spectrum.closest('.room')!;
  const separator = getComputedStyle(composer);
  const workspaceBorder = getComputedStyle(get('workspace-caption')!).borderBottomColor;
  if (panelStyle.borderRadius !== '0px' || panelStyle.borderTopWidth !== '0px' ||
      panelStyle.backgroundColor !== getComputedStyle(room).backgroundColor ||
      Math.abs(area.width - composer.getBoundingClientRect().width) > 1)
    throw new Error('spectrum should blend into the entire composer area without a frame');
  if (separator.borderTopWidth !== '1px' || separator.borderTopColor !== workspaceBorder)
    throw new Error('the separator above the accompaniment view was hidden');
  if (!get('music-open')?.classList.contains('control-music-active') ||
      getComputedStyle(document.querySelector('.roster-music-note')!).animationName !== 'music-note-turn')
    throw new Error('active accompaniment indicators were missing');
  await capture('accompaniment-spectrum.png');
  await pointer(area.left + area.width / 2, area.top + area.height / 2);
  await until(() => opacity(spectrum) < .02 && opacity(entry) > .98);
  if (getComputedStyle(spectrum).transitionDuration !== '0.24s' || getComputedStyle(entry).transitionDuration !== '0.24s')
    throw new Error('editor and spectrum do not crossfade');
  fill('chat-text', '伴奏播放时保留草稿');
  await pointer(4, 4);
  await delay(280);
  if (textarea.value !== '伴奏播放时保留草稿' || opacity(spectrum) > .02 || opacity(entry) < .98)
    throw new Error('the draft did not keep the composer visible');
  fill('chat-text', '');
  await until(() => opacity(spectrum) > .98 && opacity(entry) < .02);
  textarea.focus();
  await until(() => opacity(spectrum) < .02 && opacity(entry) > .98);
  textarea.blur();
  await until(() => opacity(spectrum) > .98);
  if (Math.abs(area.height - spectrum.getBoundingClientRect().height) > .5)
    throw new Error('the accompaniment view changed the composer height');
}

async function inspectAccompaniment(test: 'music-open' | 'peer-accompaniment', source: string, music: boolean) {
  const trigger = await until(() => {
    const button = get<HTMLButtonElement>(test);
    if (!button || document.querySelector('dialog[open]')) return null;
    const rect = button.getBoundingClientRect();
    return button.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)) ? button : null;
  });
  const bounds = trigger.getBoundingClientRect();
  const moveToButton = () => call('qa.mouse-move', { x: Math.round(bounds.left + bounds.width / 2), y: Math.round(bounds.top + bounds.height / 2) });
  await moveToButton();
  const popup = await until(async () => {
    const panel = get('accompaniment-details');
    if (!panel) await moveToButton();
    return panel?.textContent?.includes(source) && (!music || panel.textContent.includes('测试曲目')) ? panel : null;
  }, 9500).catch(() => { throw new Error('the accompaniment tooltip did not show ' + source); });
  const progress = popup.querySelector('progress');
  const readyImage = (id: string) => (get<HTMLImageElement>(id)?.naturalWidth ?? 0) > 0;
  if (music || test === 'music-open') {
    await until(() => readyImage('accompaniment-app-icon'), 5000)
      .catch(() => { throw new Error('the app icon did not load for ' + source); });
  }
  if (music) {
    if (!popup.textContent?.includes('测试艺人') || !progress || progress.max !== 180000 || progress.value < 24000)
      throw new Error('accompaniment details are missing the artist or timeline');
    const position = progress.value;
    await until(() => progress.value >= position + 600, 3500);
    await until(() => readyImage('accompaniment-cover'), 5000);
  } else if (progress || popup.querySelector('.accompaniment-track')) {
    throw new Error('a non-music app exposed track details');
  }
  if (document.querySelector('dialog[open]')) throw new Error('hover opened a dialog instead of the accompaniment tooltip');
  if (test === 'music-open' && music) await capture('accompaniment-details.png');
  if (test === 'peer-accompaniment') trigger.click();
  await call('qa.mouse-move', { x: 4, y: 4 });
  if (test === 'peer-accompaniment') {
    if (!get('accompaniment-details') || trigger.getAttribute('aria-expanded') !== 'true') throw new Error('remote note did not pin its tooltip');
    trigger.click();
  }
  await until(() => !get('accompaniment-details'));
}

async function startIsolated(executable: string, wanted: number, excluded: number) {
  const raw: number[] = [];
  const off = subscribe<string>('accompaniment.pcm', (buffer) => {
    if (raw.length >= 53000) return;
    const bytes = atob(buffer);
    for (let i = 0; i + 1 < bytes.length; i += 2) raw.push(((bytes.charCodeAt(i) | bytes.charCodeAt(i + 1) << 8) << 16 >> 16) / 32768);
  });
  try {
    const item = await until(() => document.querySelector<HTMLButtonElement>('[data-process="' + executable + '" i]'));
    item.click();
    await click('music-start');
    await until(() => get('music-stop'));
    await until(() => raw.length >= 45000, 14000);
    const samples = raw.slice(8820, 44100);
    const selected = rmsAt(samples, wanted), other = rmsAt(samples, excluded);
    if (selected < 0.00005 || selected < other * 12) throw new Error('process audio isolation assertion failed');
    return { selected: Number(selected.toFixed(7)), excluded: Number(other.toFixed(7)), ratio: Number((selected / Math.max(other, 0.00000001)).toFixed(1)) };
  } finally { off(); }
}

async function run(input: Input) {
  let stage = 'start';
  try {
    if (input.mode === 'update-reopened') {
      stage = 'default screen after update';
      await until(() => get('workspace') && get('join'));
      if ((await stats()).status !== 'idle' || document.querySelector('dialog[open]'))
        throw new Error('the previous client state was restored after update');
      await call('qa.report', { ok: true, reopened: true, defaultScreen: true });
      await call('qa.exit');
      return;
    }
    if (input.mode === 'resume' || input.mode === 'signed-out') {
      if (input.mode === 'resume') {
        stage = 'automatic login on restart';
        await until(() => get('workspace'));
        if (document.getElementById('root')?.dataset.loginSeen) throw new Error('login page was displayed during automatic login');
        stage = 'explicit sign-out';
        await click('settings-open');
        await click('logout');
      } else {
        stage = 'signed-out restart';
      }
      await until(() => get('login-screen'));
      const remembered = get<HTMLInputElement>('username')?.value === input.username &&
        get<HTMLInputElement>('password')?.value === input.password;
      if (!remembered || get('workspace')) throw new Error('remembered login form mismatch');
      await call('qa.report', { ok: true, autoLogin: input.mode === 'resume', prefilledAfterSignOut: remembered });
      await call('qa.exit');
      return;
    }
    await until(() => get('login-screen'));
    const pre = await call<{ configured: boolean; accompanimentSupported: boolean }>('app.bootstrap');
    if (pre.configured) throw new Error('isolated profile should be blank');
    if (input.number === 1) { await delay(320); await capture('login.png'); }
    stage = 'authentication guard';
    let prevented = false;
    try { await call('voice.join', { channelId: 'voice-lobby' }); } catch { prevented = true; }
    if (!prevented) throw new Error('anonymous join was not rejected');

    stage = 'configure';
    await click('profile-open');
    await until(() => get('endpoint'));
    fill('endpoint', input.endpoint);
    await click('save-profile');
    await until(() => !get('endpoint'));
    if (input.mode === 'config') { await call('qa.report', { ok: true, configured: true }); return; }

    stage = 'invalid credentials';
    if (input.number === 1) {
      fill('username', input.username); fill('password', 'invalid-test-input');
      await click('login');
      await until(() => get('login-error'));
      if (get<HTMLInputElement>('password')?.value !== '') throw new Error('password field not cleared');
    }
    stage = 'valid credentials';
    fill('username', input.username); fill('password', input.password);
    await click('login');
    await until(() => get('workspace'));
    if (input.mode === 'optional-update' || input.mode === 'forced-update' || input.mode === 'immediate-update' || input.mode === 'required-exit') {
      stage = 'client update offer';
      const required = input.mode !== 'optional-update';
      const banner = await until(() => get('update-banner'));
      if (banner.textContent?.includes('必需更新') !== required || get('update-skip')) throw new Error('incorrect update offer');
      if (!required && (await call<{ queued: boolean }>('qa.update.plan')).queued)
        throw new Error('untouched optional update queued an installer');
      if (input.mode === 'immediate-update') {
        await click('join');
        await until(async () => (await stats()).status === 'connected');
      }
      await click('settings-open');
      await click('update-open');
      await until(() => get('updates-dialog'));
      await capture('update.png');
      if (input.mode === 'immediate-update') {
        await call('qa.report', { ok: true, required, startedInCall: true });
        await click('dialog-update-now');
        return;
      }
      if (input.mode !== 'required-exit') {
        await click('dialog-update-later');
        await until(() => get('updates-dialog')?.textContent?.includes('退出时自动安装'));
      }
      closeModal();
      if (!get('update-banner')) throw new Error('update notice disappeared');
      stage = 'verified installer queued on exit';
      const result = await call<{ queued: boolean; required: boolean; version: string }>('qa.update.plan');
      if (!result.queued || result.required !== required || result.version !== input.releaseVersion) throw new Error('verified package was not queued on exit');
      await call('qa.report', { ok: true, required, version: result.version });
      await call('qa.exit');
      return;
    }
    if (input.mode === 'persist') {
      stage = 'new update control in audio settings';
      await click('settings-open');
      const audioSettings = await until(() => get('audio-settings'));
      const preset = get<HTMLSelectElement>('voice-bitrate');
      if (preset?.value !== '64000' || Array.from(preset.options, item => item.value).join(',') !== '16000,24000,40000,48000,64000,80000,96000')
        throw new Error('incorrect microphone bitrate presets');
      const updateButton = get('update-open')?.getBoundingClientRect();
      const saveButton = get('save-audio-settings')?.getBoundingClientRect();
      if (!updateButton || !saveButton || updateButton.right >= saveButton.left || Math.abs(updateButton.top - saveButton.top) > 1 ||
          audioSettings.querySelector('[data-testid="cache-open"]')) throw new Error('audio settings controls are misplaced');
      await click('update-open');
      await until(() => get('updates-dialog'));
      closeModal();
      stage = 'microphone record and playback';
      await click('settings-open');
      await click('mic-record');
      await until(() => get('mic-check')?.getAttribute('data-phase') === 'recording');
      await until(() => /dBFS 峰值/.test(get('mic-peak')?.textContent ?? ''), 7000);
      await until(() => !get<HTMLButtonElement>('mic-preview')?.disabled);
      await capture('audio-settings.png');
      await click('mic-preview');
      await until(() => get('mic-test-feedback')?.textContent?.includes('试听完成'));
      await click('save-audio-settings');
      await until(() => !get('audio-settings'));
      stage = 'close to tray and restore';
      const hidden = await call<{ hidden: boolean; trayVisible: boolean }>('qa.close-to-tray');
      if (!hidden.hidden || !hidden.trayVisible) throw new Error('window did not move to the tray');
      const restored = await call<{ visible: boolean; minimized: boolean }>('qa.open-again');
      if (!restored.visible || restored.minimized || !get('workspace')) throw new Error('second launch did not restore the tray window');
      const unminimized = await call<{ visible: boolean; minimized: boolean }>('qa.open-again', { minimize: true });
      if (!unminimized.visible || unminimized.minimized || !get('workspace')) throw new Error('second launch did not unminimize the window');
      await call('qa.report', { ok: true, microphoneSample: true, closeToTray: true, trayRestore: true, repeatedLaunchRestoresWindow: true });
      await call('qa.exit');
      return;
    }
    if (input.number === 1 && input.accountEndpoints) {
      stage = 'open personal profile';
      await click('account-open');
      await until(() => get('account-bio'));
      stage = 'save personal profile';
      fill('account-bio', '语音联调测试');
      await click('account-save');
      await until(() => {
        const warning = document.querySelector('dialog[open] [role="alert"]')?.textContent;
        if (warning) throw new Error(warning);
        return document.querySelector('dialog[open] [role="status"]');
      });
      await capture('account-settings.png');
      closeModal();
    }
    if (input.accountEndpoints && input.mode !== 'full') {
      stage = 'preview and chat join guard';
      await until(async () => {
        try {
          await expectForbidden(() => call('chat.history', { channelId: 'voice-lobby', limit: 4 }), 'join_voice_for_chat');
          return true;
        } catch (error) {
          if (error instanceof NativeError && error.code === 'cache_changed') return false;
          throw error;
        }
      });
      if (get('chat-pane')) throw new Error('chat visible before joining');
      if (input.number === 1) {
        stage = 'settings placement and column widths';
        await workspaceControlsQA();
        stage = 'hot-plugged microphone notice';
        await microphoneNoticeQA();
        stage = 'create and edit a group';
        await click('group-create');
        await until(() => get('group-name'));
        fill('group-name', '联调大频道');
        await click('group-save');
        await until(() => get('workspace-caption')?.textContent?.includes('联调大频道'));
        await click('group-edit');
        fill('group-name', '联调大频道已编辑');
        await click('group-save');
        await until(() => get('workspace-caption')?.textContent?.includes('联调大频道已编辑'));
        stage = 'create a voice channel';
        await click('channel-create');
        await until(() => get('channel-name'));
        fill('channel-name', '联调语音室');
        await click('channel-save');
        await until(() => !get('channel-name'));
        const created = await until(async () => (await call<Workspace>('workspace.state')).channels.find(channel => channel.name === '联调语音室'));
        await until(() => get('channel-' + created.id));
        if (!get('room-count')?.textContent?.includes('0 /') || document.querySelector('.roster-directory-member') || get('roster-peer'))
          throw new Error('the empty channel shows workspace members from outside the selected channel');
        stage = 'edit a voice channel';
        await click('channel-edit-' + created.id);
        await until(() => get('channel-name'));
        fill('channel-name', '联调语音室已编辑');
        await click('channel-save');
        await until(() => !get('channel-name'));
        await until(async () => (await call<Workspace>('workspace.state')).channels.find(channel => channel.name === '联调语音室已编辑'));
        stage = 'delete a voice channel';
        await click('channel-edit-' + created.id);
        await click('channel-delete');
        await until(() => get('channel-delete')?.textContent === '确认删除');
        await click('channel-delete');
        await until(() => !get('channel-' + created.id));
        stage = 'delete a group';
        await click('group-edit');
        await click('group-delete');
        await until(() => get('group-delete')?.textContent === '确认删除');
        await click('group-delete');
        await until(() => !get('group-name'));
        await click('group-default');
        stage = 'server-driven voice preview';
        await until(() => get('roster-peer'));
        if (get('chat-pane')) throw new Error('chat visible during voice preview');
        await capture('voice-preview.png');
      } else if (input.number === 2) {
        await expectForbidden(() => call('channel.create', { name: '权限测试', capacity: 5 }), 'admin_required');
      }
    }
    stage = 'join';
    await click('join');
    if (input.mode === 'full') {
      const warning = await until(() => {
        const text = get('voice-notice')?.textContent ?? '';
        return text.includes('房间已满') ? text : null;
      });
      if (input.accountEndpoints) {
        stage = 'change own password';
        await click('account-open');
        await click('account-password-open');
        const next = Array.from(crypto.getRandomValues(new Uint8Array(24)), value => value.toString(16).padStart(2, '0')).join('');
        fill('current-password', input.password);
        fill('new-password', next);
        fill('repeat-password', next);
        await click('account-save');
        await until(() => get('login-screen'));
        stage = 'reject old password';
        fill('password', input.password);
        await click('login');
        await until(() => get('login-error'));
        stage = 'accept new password';
        fill('password', next);
        await click('login');
        await until(() => get('workspace'));
      }
      await call('qa.report', { ok: true, roomFull: Boolean(warning), passwordChanged: Boolean(input.accountEndpoints), users: (await stats()).users });
      return;
    }
    await until(() => get('roster-self'));
    const initialMicrophone = await until(async () => {
      const report = await stats();
      const mic = report.microphone;
      return report.mic && mic?.enhancedNoiseSuppression && mic.maxBitrate === 64000 &&
        mic.noiseSuppression === false && mic.echoCancellation && mic.autoGainControl ? mic : null;
    });

    stage = 'five participants';
    await until(async () => (await stats()).users === 5, 35000);
    if (input.number === 1) {
      await click('settings-open');
      await until(() => get('audio-settings'));
      await capture('audio-settings.png');
      closeModal();
    }
    if (input.accountEndpoints && input.number <= 2) {
      stage = 'chat history image and deletion';
      await chatQA(input.number);
      if (notificationPlaysForLab('private-message') !== 0)
        throw new Error('channel messages triggered a private message sound');
      stage = 'private conversations';
      await privateChatQA(input.number);
      const joins = notificationPlaysForLab('voice-join');
      const departures = notificationPlaysForLab('voice-leave');
      stage = 'member role and moderation controls';
      await moderateQA(input.number);
      stage = 'participant notification sounds';
      if (input.number === 2) {
        await click('leave');
        await until(async () => (await stats()).status === 'idle');
        await delay(900);
        await click('join');
        await until(async () => (await stats()).users === 5);
        if (notificationPlaysForLab('voice-join') !== joins || notificationPlaysForLab('voice-leave') !== departures)
          throw new Error('local voice disconnect or reconnect triggered a peer sound');
      } else {
        await until(() => notificationPlaysForLab('voice-leave') > departures);
        await until(() => notificationPlaysForLab('voice-join') > joins);
        if (notificationPlaysForLab('voice-join') !== joins + 1 || notificationPlaysForLab('voice-leave') !== departures + 1)
          throw new Error('the same participant change played more than once');
      }
    }
    stage = 'four incoming microphone tracks';
    const microphones = await until(async () => {
      const report = await stats();
      const inbound = report.tracks.filter(track => !track.music && track.attached && !track.muted && track.packets > 12);
      return report.mic && inbound.length === 4 ? inbound : null;
    }, 35000);
    let processing: Stats['microphone'];
    if (input.number === 1) {
      stage = 'reconfigure published microphone';
      await click('settings-open');
      await click('noise-suppression');
      await click('echo-cancellation');
      await click('auto-gain-control');
      const bitrate = get<HTMLSelectElement>('voice-bitrate');
      if (!bitrate) throw new Error('missing bitrate control');
      bitrate.value = '96000';
      bitrate.dispatchEvent(new Event('change', { bubbles: true }));
      await click('save-audio-settings');
      processing = await until(async () => {
        const report = await stats();
        const mic = report.microphone;
        return report.mic && mic?.enhancedNoiseSuppression === false && mic.noiseSuppression === false &&
          mic.echoCancellation === false && mic.autoGainControl === false && mic.maxBitrate === 96000 ? mic : null;
      }, 12000);
    }
    let isolation: unknown = null;
    let remoteMusic: TrackReport | null = null;
    let spectrumVerified = false;
    if (input.expectMusic && input.number === 1) {
      stage = 'selected process audio';
      await click('music-open');
      await until(() => get('process-list'));
      const sourceA = await startIsolated('SquadToneA.exe', 540, 1390);
      if (!(await stats()).mic) throw new Error('sharing disabled the microphone');
      await capture('accompaniment.png');
      closeModal();
      stage = 'reactive accompaniment indicators and composer switching';
      if (input.accountEndpoints) await accompanimentSpectrumQA();
      else await until(() => accompanimentLevel() > .2, 7500);
      spectrumVerified = true;
      await capture('voice-room.png');
      stage = 'local accompaniment details and live progress';
      await inspectAccompaniment('music-open', 'SquadToneA', true);
      await delay(4300);
      stage = 'restart the same accompaniment process';
      await click('music-open');
      const sameProcessRestarts = [];
      for (let attempt = 0; attempt < 3; attempt++) {
        await click('music-stop');
        await until(() => !get('music-stop'));
        sameProcessRestarts.push(await startIsolated('SquadToneA.exe', 540, 1390));
        if (!(await stats()).mic) throw new Error('restarting accompaniment disabled microphone');
      }
      stage = 'switch selected process';
      await click('music-stop');
      await until(() => !get('music-stop'));
      const sourceB = await startIsolated('SquadToneB.exe', 1390, 540);
      if (!(await stats()).mic) throw new Error('switching accompaniment disabled microphone');
      stage = 'local accompaniment from a non-music app';
      closeModal();
      await inspectAccompaniment('music-open', 'SquadToneB', false);
      await delay(2200);
      await click('music-open');
      stage = 'switch back to the original process';
      await click('music-stop');
      await until(() => !get('music-stop'));
      const switchedBack = await startIsolated('SquadToneA.exe', 540, 1390);
      if (!(await stats()).mic) throw new Error('switching back disabled microphone');
      isolation = { sourceA, sameProcessRestarts, sourceB, switchedBack };
      await click('music-stop');
      closeModal();
      await until(() => get('accompaniment-spectrum') && getComputedStyle(get('accompaniment-spectrum')!).opacity === '0');
    } else if (input.expectMusic) {
      stage = 'receiving accompaniment independently';
      remoteMusic = await until(async () => {
        const report = await stats();
        if (!report.mic || report.tracks.filter(t => !t.music && t.packets > 12).length !== 4) return null;
        return report.tracks.find(t => t.music && t.packets > 12 && t.attached && !t.muted);
      }, 36000);
      stage = 'spectrum from the received accompaniment track';
      await until(() => accompanimentLevel() > .2, 10000);
      spectrumVerified = true;
      if (input.number === 2) {
        stage = input.accountEndpoints ? 'received accompaniment metadata and click to pin' : 'legacy server displays accompaniment source';
        await inspectAccompaniment('peer-accompaniment', 'SquadToneA', Boolean(input.accountEndpoints));
        await click('deafen');
        await until(async () => {
          const report = await stats();
          return !report.mic && report.tracks.every(t => t.muted);
        });
        await until(() => accompanimentLevel() > .2, 7500);
        await click('deafen');
        await until(async () => (await stats()).mic);
      }
    } else if (input.number === 1) {
      await capture('voice-room.png');
    }
    await call('qa.report', { ok: true, users: 5, mic: true, remoteMicrophones: microphones.length, voicePackets: microphones.map(t => t.packets),
      remoteMusic, isolation, processing, spectrumVerified, chatVerified: input.accountEndpoints && input.number <= 2, moderationVerified: input.accountEndpoints && input.number <= 2,
      notificationsVerified: input.accountEndpoints && input.number <= 2 });
  } catch (failure) {
    const voiceError = get('voice-notice')?.textContent?.slice(0, 140) ?? '';
    const loginError = get('login-error')?.textContent?.slice(0, 140) ?? '';
    const account = get<HTMLButtonElement>('account-save');
    const accountError = account?.form?.querySelector('[role="alert"]')?.textContent?.slice(0, 140) ?? '';
    const accountForm = account && {
      open: Boolean(account.closest('dialog')?.open), valid: account.form?.checkValidity(), disabled: account.disabled,
      notice: Boolean(account.form?.querySelector('[role="status"]')),
    };
    if (account) await capture('account-settings-failed.png').catch(() => {});
    const dialogError = document.querySelector('dialog[open] [role="alert"]')?.textContent?.slice(0, 140) ?? '';
    const chatError = get('chat-pane')?.querySelector('[role="alert"]')?.textContent?.slice(0, 140) ?? '';
    const code = failure instanceof NativeError ? failure.code : undefined;
    const error = failure instanceof Error ? failure.message.slice(0, 160) : '';
    const snapshot = await lab.squadVoiceStats?.().catch(() => undefined);
    await call('qa.report', { ok: false, stage, error, code, voiceError, loginError, accountError, accountForm, dialogError, chatError, snapshot }).catch(() => {});
  }
}
lab.squadVoiceLab = input => { void run(input); };

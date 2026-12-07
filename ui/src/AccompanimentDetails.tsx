import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Music2 } from 'lucide-react';
import { call } from './native';
import type { AccompanimentArtwork, AccompanimentArtworkRef, TimedPlayback } from './native';

type Props = {
  label: string;
  test: string;
  source?: string | null;
  playback?: TimedPlayback | null;
  artwork?: AccompanimentArtwork | null;
  artworkRef?: AccompanimentArtworkRef;
  now: number;
  className?: string;
  onClick?: () => void;
};

function clock(milliseconds: number) {
  const seconds = Math.floor(milliseconds / 1000);
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
}

export function AccompanimentButton({ label, test, source, playback, artwork, artworkRef, now, className = '', onClick }: Props) {
  const anchor = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const id = useId();
  const [peek, setPeek] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [fetched, setFetched] = useState<{ key: string; artwork: AccompanimentArtwork }>();
  const remote = !onClick;
  const available = remote || Boolean(source);
  const open = available && (peek || pinned);
  const details = playback && Math.abs(now - playback.observedAt) < 12_000 ? playback.details : undefined;
  const elapsed = details?.playing && playback ? Math.max(0, now - playback.observedAt) * (details.rate ?? 1) : 0;
  const total = details?.durationMs ?? 0;
  const position = details?.positionMs != null && total > 0 ? Math.min(total, Math.max(0, details.positionMs + elapsed)) : null;
  const { channelId, memberId, trackId, artworkId } = artworkRef ?? {};
  const artworkKey = artworkId && trackId ? trackId + ':' + artworkId : undefined;
  const cardArtwork = remote ? fetched?.key === artworkKey ? fetched?.artwork : undefined : artwork;

  const dismiss = () => { setPeek(false); setPinned(false); };
  useEffect(() => { if (!available) setPeek(false); }, [available]);
  useEffect(() => {
    if (!open || !artworkKey || fetched?.key === artworkKey || !channelId || !memberId || !trackId || !artworkId) return;
    let active = true;
    void call<AccompanimentArtwork>('accompaniment.artwork', { channelId, memberId, trackId, artworkId })
      .then(result => { if (active) setFetched({ key: artworkKey, artwork: result }); })
      .catch(() => {});
    return () => { active = false; };
  }, [open, artworkKey, channelId, memberId, trackId, artworkId, fetched?.key]);
  useLayoutEffect(() => {
    const button = anchor.current;
    const popup = panel.current;
    if (!open || !button || !popup) return;
    const place = () => {
      const rect = button.getBoundingClientRect();
      const { offsetWidth: width, offsetHeight: height } = popup;
      const x = remote ? rect.left - width - 9 : rect.left + (rect.width - width) / 2;
      const y = remote ? rect.top + (rect.height - height) / 2 : rect.top - height - 9;
      popup.style.left = Math.max(8, Math.min(x, window.innerWidth - width - 8)) + 'px';
      popup.style.top = Math.max(8, Math.min(y, window.innerHeight - height - 8)) + 'px';
    };
    const layout = button.closest(remote ? '.roster' : '.voice-dock');
    const observer = new ResizeObserver(place);
    observer.observe(popup);
    if (layout) observer.observe(layout);
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    place();
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open, remote]);

  useEffect(() => {
    if (!open) return;
    const pointer = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (target && !panel.current?.contains(target) && !anchor.current?.contains(target)) dismiss();
    };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') dismiss(); };
    document.addEventListener('pointerdown', pointer);
    document.addEventListener('keydown', escape);
    window.addEventListener('blur', dismiss);
    return () => {
      document.removeEventListener('pointerdown', pointer);
      document.removeEventListener('keydown', escape);
      window.removeEventListener('blur', dismiss);
    };
  }, [open]);

  return <>
    <button type="button" ref={anchor} className={'icon-button ' + className} aria-label={label} data-testid={test}
      title={available ? undefined : label} aria-pressed={remote ? undefined : Boolean(source)}
      aria-expanded={remote ? open : undefined} aria-describedby={open ? id : undefined}
      onPointerEnter={() => setPeek(true)} onPointerLeave={() => setPeek(false)}
      onFocus={event => { if (event.currentTarget.matches(':focus-visible')) setPeek(true); }}
      onBlur={() => setPeek(false)}
      onClick={() => {
        if (onClick) { dismiss(); onClick(); }
        else if (pinned) dismiss();
        else setPinned(true);
      }}><Music2 size={15} className={remote ? 'roster-music-note' : undefined} aria-hidden="true" /></button>
    {open && createPortal(
      <div id={id} ref={panel} role="tooltip" data-testid="accompaniment-details" className={'accompaniment-popover' + (pinned ? ' pinned' : '')}>
        <div className="accompaniment-source">
          {cardArtwork?.iconPng ? <img className="accompaniment-source-icon" data-testid="accompaniment-app-icon" alt=""
            src={'data:image/png;base64,' + cardArtwork.iconPng} /> : <Music2 size={15} aria-hidden="true" />}
          <strong>{source || '共享伴奏'}</strong>
        </div>
        {details && <div className="accompaniment-track">
          <div className="accompaniment-track-row">
            {cardArtwork?.coverJpeg && <img className="accompaniment-cover" data-testid="accompaniment-cover" alt=""
              src={'data:image/jpeg;base64,' + cardArtwork.coverJpeg} />}
            <div>
              <strong className="accompaniment-title">{details.title}</strong>
              {(details.artist || typeof details.playing === 'boolean') && <div className="accompaniment-byline">
                {details.artist && <span>{details.artist}</span>}{typeof details.playing === 'boolean' && <span>{details.playing ? '正在播放' : '已暂停'}</span>}
              </div>}
            </div>
          </div>
          {position != null && <div className="accompaniment-timeline">
            <progress aria-label="播放进度" value={position} max={total} />
            <div><span>{clock(position)}</span><span>{clock(total)}</span></div>
          </div>}
        </div>}
      </div>, document.body)}
  </>;
}

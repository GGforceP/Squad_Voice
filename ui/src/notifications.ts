export type NotificationCue = 'private-message' | 'voice-join' | 'voice-leave';

type NotificationAudio = HTMLAudioElement & {
  sinkId?: string;
  setSinkId?: (id: string) => Promise<void>;
};

const players = new Map<NotificationCue, NotificationAudio>();
const playedForLab = new Map<NotificationCue, number>();

export async function playNotification(cue: NotificationCue, speakerId: string) {
  try {
    let audio = players.get(cue);
    if (!audio) {
      audio = new Audio(import.meta.env.BASE_URL + 'audio/' + cue + '.ogg');
      players.set(cue, audio);
    }
    if (audio.setSinkId) {
      const sink = speakerId === 'default' ? '' : speakerId;
      if (sink !== audio.sinkId) {
        try { await audio.setSinkId(sink); }
        catch { await audio.setSinkId(''); }
      }
    }
    audio.currentTime = 0;
    await audio.play();
    if (import.meta.env.MODE === 'qa') playedForLab.set(cue, notificationPlaysForLab(cue) + 1);
  } catch {
    // Audio output can disappear during playback without interrupting chat or voice.
  }
}

export function notificationPlaysForLab(cue: NotificationCue) {
  return playedForLab.get(cue) ?? 0;
}

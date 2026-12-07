using System;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Threading;
using System.Threading.Tasks;

namespace SquadVoice {
    internal sealed class PlaybackDetails {
        public string title, artist, coverJpeg;
        public bool? playing;
        public long? positionMs, durationMs;
        public double? rate;
    }

    internal static class MediaPlayback {
        private static readonly string[][] Players = {
            new[] { "spotify", "spotifyab.spotifymusic" },
            new[] { "kugou", "kgmusic", "kugoumusic" },
            new[] { "cloudmusic", "neteasecloudmusic" },
            new[] { "qqmusic" }, new[] { "kwmusic" },
            new[] { "applemusic", "appleinc.applemusicwin" },
            new[] { "itunes", "appleinc.itunes" },
            new[] { "foobar2000" }, new[] { "winamp" }, new[] { "aimp" },
            new[] { "music.ui", "microsoft.zunemusic" }
        };
        private static readonly Lazy<SessionReader> Sessions = new Lazy<SessionReader>(() => new SessionReader(), LazyThreadSafetyMode.PublicationOnly);

        public static string ProcessName(int pid) {
            try { using (var process = Process.GetProcessById(pid)) return process.ProcessName; }
            catch (ArgumentException) { return null; }
            catch (InvalidOperationException) { return null; }
            catch (System.ComponentModel.Win32Exception) { return null; }
        }
        private static string[] Player(string process) {
            return Players.FirstOrDefault(names => names.Contains(process, StringComparer.OrdinalIgnoreCase));
        }
        public static bool IsMusicPlayer(string process) { return Player(process) != null; }

        public static PlaybackDetails Read(int pid, string process, CoverCache cover = null) {
            var aliases = Player(process);
            if (aliases == null || !string.Equals(process, ProcessName(pid), StringComparison.OrdinalIgnoreCase)) return null;
            PlaybackDetails details = null;
            try { details = Sessions.Value.Read(aliases, cover); }
            catch (Exception error) { if (!Unavailable(error)) throw; }
            if (details != null) return details;
            bool active;
            var label = ProcessDiscovery.ReadSessionDisplayName(pid, process, out active);
            if (active && aliases[0] == "kugou") {
                var caption = ReadKuGouCaption(pid);
                if (caption != null) return caption;
            }
            return label == null ? null : new PlaybackDetails { title = label };
        }

        private static PlaybackDetails ReadKuGouCaption(int pid) {
            const string suffix = " - 酷狗音乐";
            string caption;
            try { using (var process = Process.GetProcessById(pid)) caption = process.MainWindowTitle.Trim(); }
            catch (ArgumentException) { return null; }
            catch (InvalidOperationException) { return null; }
            catch (System.ComponentModel.Win32Exception) { return null; }
            if (!caption.EndsWith(suffix, StringComparison.Ordinal)) return null;
            var track = caption.Substring(0, caption.Length - suffix.Length);
            var separator = track.IndexOf(" - ", StringComparison.Ordinal);
            var title = Clean(separator < 0 ? track : track.Substring(separator + 3), 120);
            if (title.Length == 0) return null;
            return new PlaybackDetails { title = title, artist = separator < 0 ? null : Clean(track.Substring(0, separator), 100) };
        }

        private static bool Unavailable(Exception error) {
            return error is TargetInvocationException || error is TypeLoadException || error is System.IO.FileNotFoundException ||
                error is InvalidOperationException || error is System.Runtime.InteropServices.COMException ||
                error is AggregateException || error is NotSupportedException || error is InvalidCastException;
        }

        internal static string Clean(string value, int limit) {
            var result = new string((value ?? "").Select(c => char.IsControl(c) ? ' ' : c).Take(limit).ToArray()).Trim();
            return result.Length > 0 && char.IsHighSurrogate(result[result.Length - 1]) ? result.Substring(0, result.Length - 1) : result;
        }

        internal sealed class CoverCache {
            private string track, image;
            private DateTime retry;

            public string Read(string key, Func<string> load) {
                if (track != key) {
                    track = key;
                    image = null;
                    retry = DateTime.MinValue;
                }
                if (image == null && DateTime.UtcNow >= retry) {
                    retry = DateTime.UtcNow.AddSeconds(8);
                    try { image = load(); }
                    catch (Exception error) { if (!Unavailable(error)) throw; }
                }
                return image;
            }
        }

        // Resolve WinRT at runtime to keep the Windows desktop build compatible with the existing .NET Framework toolchain.
        internal sealed class SessionReader {
            private readonly Type manager = RuntimeType("SessionManager");
            private readonly Type session = RuntimeType("Session");
            private readonly Type properties = RuntimeType("SessionMediaProperties");
            private readonly Type playback = RuntimeType("SessionPlaybackInfo");
            private readonly Type timeline = RuntimeType("SessionTimelineProperties");
            private readonly MethodInfo asTask;
            private readonly Assembly runtime;
            private readonly object sessionManager;

            public SessionReader() {
                var frameworkVersion = typeof(object).Assembly.GetName().Version;
                runtime = Assembly.Load("System.Runtime.WindowsRuntime, Version=" + frameworkVersion + ", Culture=neutral, PublicKeyToken=b77a5c561934e089");
                asTask = runtime.GetType("System.WindowsRuntimeSystemExtensions", true).GetMethods().First(m =>
                    m.Name == "AsTask" && m.IsGenericMethodDefinition && m.GetParameters().Length == 1 &&
                    m.GetParameters()[0].ParameterType.Name == "IAsyncOperation`1");
                sessionManager = Await(manager.GetMethod("RequestAsync").Invoke(null, null), manager);
                if (sessionManager == null) throw new InvalidOperationException();
            }

            public PlaybackDetails Read(string[] aliases, CoverCache cover = null) {
                var matches = new List<object>();
                foreach (var item in (IEnumerable)manager.GetMethod("GetSessions").Invoke(sessionManager, null)) {
                    var id = (string)session.GetProperty("SourceAppUserModelId").GetValue(item, null);
                    if (Matches(id, aliases)) matches.Add(item);
                }
                if (matches.Count != 1) return null;
                var current = matches[0];
                var media = Await(session.GetMethod("TryGetMediaPropertiesAsync").Invoke(current, null), properties);
                if (media == null) return null;
                var title = Clean((string)properties.GetProperty("Title").GetValue(media, null), 120);
                if (title.Length == 0) return null;
                var result = new PlaybackDetails { title = title, artist = Clean((string)properties.GetProperty("Artist").GetValue(media, null), 100) };
                try { ReadTimeline(current, result); }
                catch (Exception error) { if (!Unavailable(error)) throw; }
                if (cover != null) {
                    var album = (string)properties.GetProperty("AlbumTitle").GetValue(media, null);
                    var appId = (string)session.GetProperty("SourceAppUserModelId").GetValue(current, null);
                    result.coverJpeg = cover.Read(string.Join("\n", appId, title, result.artist, album),
                        () => ReadThumbnail(properties.GetProperty("Thumbnail").GetValue(media, null)));
                }
                return result;
            }

            internal string ReadThumbnail(object thumbnail) {
                if (thumbnail == null) return null;
                var reference = StorageType("IRandomAccessStreamReference");
                var streamType = StorageType("IRandomAccessStreamWithContentType");
                var convert = runtime.GetType("System.IO.WindowsRuntimeStreamExtensions", true).GetMethods().First(m =>
                    m.Name == "AsStream" && m.GetParameters().Length == 1 && m.GetParameters()[0].ParameterType.Name == "IRandomAccessStream");
                var stream = Await(reference.GetMethod("OpenReadAsync").Invoke(thumbnail, null), streamType);
                if (stream == null) return null;
                Stream managed;
                try { managed = (Stream)convert.Invoke(null, new[] { stream }); }
                catch {
                    var disposable = stream as IDisposable;
                    if (disposable != null) disposable.Dispose();
                    throw;
                }
                using (managed) return MediaArtwork.Cover(managed);
            }

            private static Type StorageType(string name) {
                return Type.GetType("Windows.Storage.Streams." + name + ", Windows.Storage, ContentType=WindowsRuntime", true);
            }

            private static bool Matches(string id, string[] aliases) {
                if (string.IsNullOrEmpty(id)) return false;
                var application = id.Substring(id.LastIndexOfAny(new[] { '/', '\\' }) + 1);
                return aliases.Any(name => application.Equals(name, StringComparison.OrdinalIgnoreCase) ||
                    application.Equals(name + ".exe", StringComparison.OrdinalIgnoreCase) ||
                    application.StartsWith(name + "_", StringComparison.OrdinalIgnoreCase));
            }

            private void ReadTimeline(object current, PlaybackDetails result) {
                var info = session.GetMethod("GetPlaybackInfo").Invoke(current, null);
                if (info != null) {
                    var status = playback.GetProperty("PlaybackStatus").GetValue(info, null).ToString();
                    if (status == "Playing" || status == "Paused") result.playing = status == "Playing";
                    var rate = playback.GetProperty("PlaybackRate").GetValue(info, null) as double?;
                    if (rate >= .25 && rate <= 4) result.rate = rate;
                }
                var times = session.GetMethod("GetTimelineProperties").Invoke(current, null);
                if (times == null) return;
                var start = (TimeSpan)timeline.GetProperty("StartTime").GetValue(times, null);
                var end = (TimeSpan)timeline.GetProperty("EndTime").GetValue(times, null);
                var position = (TimeSpan)timeline.GetProperty("Position").GetValue(times, null);
                var updated = (DateTimeOffset)timeline.GetProperty("LastUpdatedTime").GetValue(times, null);
                var duration = end.TotalMilliseconds - start.TotalMilliseconds;
                if (duration <= 0 || duration > TimeSpan.FromHours(12).TotalMilliseconds || updated.Year < 2000) return;
                var elapsed = result.playing == true ? Math.Max(0, (DateTimeOffset.UtcNow - updated).TotalMilliseconds) * (result.rate ?? 1) : 0;
                result.durationMs = (long)duration;
                result.positionMs = (long)Math.Max(0, Math.Min(duration, position.TotalMilliseconds - start.TotalMilliseconds + elapsed));
            }

            private object Await(object operation, Type type) {
                if (operation == null) return null;
                var task = (Task)asTask.MakeGenericMethod(type).Invoke(null, new[] { operation });
                return task.Wait(1200) ? task.GetType().GetProperty("Result").GetValue(task, null) : null;
            }
            private static Type RuntimeType(string suffix) {
                return Type.GetType("Windows.Media.Control.GlobalSystemMediaTransportControls" + suffix +
                    ", Windows.Foundation, ContentType=WindowsRuntime", true);
            }
        }
    }
}

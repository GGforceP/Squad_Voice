using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Threading;

namespace SquadVoice {
    internal sealed class WindowActivation {
        private const int SharingViolation = 32;
        private static readonly uint ActivateMessage = RegisterWindowMessage("SquadVoice.ActivateWindow");
        private readonly string windowProperty;

        public WindowActivation(string directory) {
            // Separate QA profiles and distinct installations may be open at the same time.
            using (var sha = SHA256.Create())
                windowProperty = "SquadVoice.Window." + Convert.ToBase64String(sha.ComputeHash(Encoding.UTF8.GetBytes(directory.ToUpperInvariant())));
        }

        public FileStream LockOrActivate(ProfileStore store) {
            var startup = Stopwatch.StartNew();
            while (true) {
                try {
                    return store.LockDirectory();
                } catch (IOException error) {
                    if ((error.HResult & 0xffff) != SharingViolation) throw;
                    if (RequestActivation()) return null;
                    if (startup.ElapsedMilliseconds >= 5000) throw;
                    Thread.Sleep(75);
                }
            }
        }

        public void Register(IntPtr handle) { SetProp(handle, windowProperty, new IntPtr(1)); }
        public void Unregister(IntPtr handle) { RemoveProp(handle, windowProperty); }
        public bool IsActivationMessage(int message) { return ActivateMessage != 0 && message == ActivateMessage; }

        private bool RequestActivation() {
            IntPtr existing = IntPtr.Zero;
            EnumWindows(delegate(IntPtr handle, IntPtr _) {
                if (GetProp(handle, windowProperty) == IntPtr.Zero) return true;
                existing = handle;
                return false;
            }, IntPtr.Zero);
            uint process;
            if (existing == IntPtr.Zero || ActivateMessage == 0 ||
                GetWindowThreadProcessId(existing, out process) == 0 || process == 0) return false;
            // Pass Windows' foreground permission from the newly launched process to the owner.
            AllowSetForegroundWindow(process);
            return PostMessage(existing, ActivateMessage, IntPtr.Zero, IntPtr.Zero);
        }

        private delegate bool EnumWindowCallback(IntPtr window, IntPtr parameter);
        [DllImport("user32.dll")] private static extern bool EnumWindows(EnumWindowCallback callback, IntPtr parameter);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern uint RegisterWindowMessage(string message);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern bool SetProp(IntPtr window, string name, IntPtr value);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern IntPtr GetProp(IntPtr window, string name);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern IntPtr RemoveProp(IntPtr window, string name);
        [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);
        [DllImport("user32.dll")] private static extern bool AllowSetForegroundWindow(uint process);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern bool PostMessage(IntPtr window, uint message, IntPtr first, IntPtr second);
    }
}

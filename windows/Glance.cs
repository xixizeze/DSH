using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Web.Script.Serialization;
using Windows.Foundation;
using Windows.Graphics.Imaging;
using Windows.Media.Ocr;
using Windows.Storage.Streams;

namespace DshGlance {
    // One short-lived request. No hooks, window activation, input, network or image files.
    interface ISource {
        int IdleSeconds();
        IntPtr Foreground();
        string App(IntPtr window);
        string Title(IntPtr window);
        IEnumerable<IntPtr> Windows();
        string Read(IntPtr window, Func<bool> stillAllowed);
    }

    static class Glance {
        static readonly Regex PrivateApp = new Regex(
            @"wechat|weixin|wecom|wework|微信|^qq|^tim$|dingtalk|dingding|钉钉|lark|feishu|飞书|teams|skype|slack|discord|telegram|whatsapp|messenger|thunderbird|outlook|^signal$|^line$|mail|zoom|wemeet|tencentmeeting|" +
            @"keepass|1password|bitwarden|lastpass|dashlane|authenticator|credential|password|passwd|wallet|paypal|alipay|bank|payment|logon|lockapp|lsass|consent|securityhealth|applicationframehost|shellexperiencehost|" +
            @"^dsh$|deepseek[ ._-]*harness|^desktop-pet|^glance$|^mstsc$|anydesk|todesk|teamviewer",
            RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);

        static readonly Regex PrivateText = new Regex(
            @"微信|企微|钉钉|飞书|私信|私聊|私密|聊天记录|收件箱|邮箱|密码|口令|密钥|秘钥|验证码|动态码|双重认证|安全验证|登录|登入|账户安全|身份验证|银行卡|网上银行|支付|收银台|钱包|无痕|隐私|隐身|无迹|受保护|深度求索助手|" +
            @"wechat|weixin|wecom|wework|webqq|(?<![a-z])qq(?![a-z])|dingtalk|feishu|microsoft ?teams|slack|discord|whatsapp|telegram|messenger|outlook|gmail|webmail|inprivate|incognito|private ?(?:window|browsing)|deepseek[ ._-]*harness|credential|password|passcode|passkey|bitwarden|keepass|1password|authenticator|verification ?code|\blog[ -]?in\b|\bsign[ -]?in\b|\bcheckout\b|payment|banking|wallet|paypal|" +
            @"\b(?:api[ _-]?key|access[ _-]?token|client[ _-]?secret|private[ _-]?key|bearer)\b|(?:gh[pousr]_|sk-|github_pat_)[a-zA-Z0-9_-]{8,}|(?:\d[\s-]?){11,}|[\w.+-]@[\w.-]+\.\w+",
            RegexOptions.IgnoreCase | RegexOptions.CultureInvariant, TimeSpan.FromMilliseconds(120));

        internal static bool SafeApp(string app) {
            return !String.IsNullOrWhiteSpace(app) && app.Length <= 80 &&
                !Regex.IsMatch(app, @"[\\/:\p{C}]") && !PrivateApp.IsMatch(app);
        }

        internal static bool Sensitive(string value) {
            // Fail closed on oversized or pathological OCR output. The caller
            // treats a regex timeout as a blocked observation.
            if (String.IsNullOrEmpty(value)) return false;
            if (value.Length > 32768) return true;
            // Only check long unbroken tokens before removing whitespace.
            // Ordinary English sentences otherwise look like credentials.
            string clean = Regex.Replace(value, @"\p{C}+", " ");
            return Regex.IsMatch(clean, @"[a-zA-Z0-9_-]{36,}") || PrivateText.IsMatch(clean) ||
                PrivateText.IsMatch(Regex.Replace(clean, @"\s+", ""));
        }

        static string Clean(string value, int limit) {
            string clean = Regex.Replace(value, @"[\s\p{C}]+", " ").Trim();
            return clean.Length <= limit ? clean : clean.Substring(0, limit);
        }

        static Dictionary<string, object> Blocked(int idle) {
            return new Dictionary<string, object> {
                { "blocked", true }, { "app", "" }, { "background", new string[0] },
                { "idleSeconds", idle }, { "error", "当前窗口不可用或受隐私保护，已跳过。" }
            };
        }

        internal static Dictionary<string, object> Sample(string mode, ISource source) {
            int idle = 0;
            try {
                if (mode != "apps" && mode != "apps-background" && mode != "read") return Blocked(idle);
                idle = source.IdleSeconds();
                var front = source.Foreground();
                if (front == IntPtr.Zero) return Blocked(idle);
                var app = source.App(front);
                if (!SafeApp(app)) return Blocked(idle);
                var title = mode == "read" ? source.Title(front) : null;
                if (mode == "read" && (String.IsNullOrWhiteSpace(title) || Sensitive(title))) return Blocked(idle);

                // No title lookup for other windows. Discard the entire observation
                // if the foreground changes or becomes private while sampling.
                var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase) { app };
                var background = new List<string>();
                if (mode == "apps-background") {
                    foreach (var window in source.Windows()) {
                        if (window == front) continue;
                        var name = source.App(window);
                        if (SafeApp(name) && seen.Add(name)) background.Add(name);
                        if (background.Count == 12) break;
                    }
                }
                bool stale = false;
                Func<bool> same = () => {
                    if (stale) return false;
                    stale = true;
                    if (source.Foreground() != front || source.App(front) != app ||
                        (mode == "read" && source.Title(front) != title)) return false;
                    stale = false;
                    return true;
                };
                if (!same()) return Blocked(idle);
                var result = new Dictionary<string, object> {
                    { "app", app }, { "background", background }, { "idleSeconds", idle }
                };
                // Title is only a local privacy and stale-window check. Never return it.
                if (mode == "read") {
                    string text;
                    try { text = source.Read(front, same); }
                    catch { text = null; }
                    if (!same() || Sensitive(text)) return Blocked(idle);
                    if (!String.IsNullOrWhiteSpace(text)) result["text"] = Clean(text, 1600);
                    else result["error"] = "未能识别窗口正文。请确认窗口完整可见且已安装 Windows 文字识别组件。";
                }
                return result;
            } catch { return Blocked(idle); }
        }

        public static void Main(string[] args) {
            var response = Sample(args.Length == 1 ? args[0] : "", new Desktop());
            using (var output = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false)))
                output.WriteLine(new JavaScriptSerializer().Serialize(response));
        }
    }

    sealed class Desktop : ISource {
        [StructLayout(LayoutKind.Sequential)]
        struct LastInput { public uint Size, Tick; }
        [StructLayout(LayoutKind.Sequential)]
        struct Rect { public int Left, Top, Right, Bottom; }
        delegate bool WindowCallback(IntPtr window, IntPtr state);
        [DllImport("user32.dll")] static extern bool GetLastInputInfo(ref LastInput info);
        [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
        [DllImport("user32.dll")] static extern IntPtr OpenInputDesktop(uint flags, bool inherit, uint access);
        [DllImport("user32.dll")] static extern bool CloseDesktop(IntPtr desktop);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        static extern bool GetUserObjectInformation(IntPtr handle, int index, StringBuilder value, int size, out int needed);
        [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
        [DllImport("user32.dll")] static extern bool IsIconic(IntPtr window);
        [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr window, uint command);
        [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out int process);
        [DllImport("user32.dll")] static extern IntPtr GetWindowLongPtrW(IntPtr window, int index);
        [DllImport("user32.dll")] static extern bool EnumWindows(WindowCallback callback, IntPtr state);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr window, StringBuilder text, int limit);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr window, StringBuilder name, int limit);
        [DllImport("user32.dll")] static extern bool GetWindowDisplayAffinity(IntPtr window, out uint flags);
        [DllImport("user32.dll")] static extern IntPtr MonitorFromWindow(IntPtr window, uint flags);
        [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr window, uint attr, out int value, int size);
        [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr window, out Rect rect);
        [DllImport("user32.dll")] static extern bool PrintWindow(IntPtr window, IntPtr dc, uint flags);
        [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr context);

        public int IdleSeconds() {
            var input = new LastInput { Size = (uint)Marshal.SizeOf(typeof(LastInput)) };
            if (!GetLastInputInfo(ref input)) throw new InvalidOperationException();
            return (int)(unchecked((uint)Environment.TickCount - input.Tick) / 1000);
        }
        public IntPtr Foreground() {
            // The session may have switched to the lock screen or a secure
            // prompt while our thread is still attached to the user's desktop.
            var desktop = OpenInputDesktop(0, false, 1); // DESKTOP_READOBJECTS
            if (desktop == IntPtr.Zero) return IntPtr.Zero;
            try {
                var name = new StringBuilder(64);
                int needed;
                if (!GetUserObjectInformation(desktop, 2, name, name.Capacity * 2, out needed) ||
                    !String.Equals(name.ToString(), "Default", StringComparison.OrdinalIgnoreCase)) return IntPtr.Zero;
                return GetForegroundWindow();
            } finally { CloseDesktop(desktop); }
        }
        public IEnumerable<IntPtr> Windows() {
            var windows = new List<IntPtr>();
            EnumWindows((w, unused) => { windows.Add(w); return windows.Count < 512; }, IntPtr.Zero);
            return windows;
        }
        public string App(IntPtr window) {
            try {
                int pid, cloaked;
                uint affinity;
                if (!IsWindowVisible(window) || IsIconic(window) || GetWindow(window, 4) != IntPtr.Zero ||
                    (GetWindowLongPtrW(window, -20).ToInt64() & 0x80) != 0 || MonitorFromWindow(window, 0) == IntPtr.Zero ||
                    DwmGetWindowAttribute(window, 14, out cloaked, 4) != 0 || cloaked != 0 ||
                    !GetWindowDisplayAffinity(window, out affinity) || affinity != 0 ||
                    GetWindowThreadProcessId(window, out pid) == 0 || pid <= 0) return null;
                var name = new StringBuilder(256);
                if (GetClassName(window, name, name.Capacity) == 0 ||
                    Regex.IsMatch(name.ToString(), @"^(?:Progman|WorkerW|Shell_TrayWnd|Shell_SecondaryTrayWnd|#32770)$")) return null;
                using (var process = Process.GetProcessById(pid)) return process.ProcessName;
            } catch { return null; }
        }
        public string Title(IntPtr window) {
            if (window != Foreground()) return null;
            var text = new StringBuilder(2048);
            int count = GetWindowText(window, text, text.Capacity);
            return count > 0 && count < text.Capacity - 1 ? text.ToString() : null;
        }

        // Capture only the foreground HWND's own client DC. Never substitute a
        // desktop screenshot, even if the application cannot render its surface.
        public string Read(IntPtr window, Func<bool> stillAllowed) {
            Rect client;
            int owner;
            SetProcessDpiAwarenessContext(new IntPtr(-4));
            if (GetWindowThreadProcessId(window, out owner) == 0 || owner <= 0 ||
                !GetClientRect(window, out client) || client.Right < 64 || client.Bottom < 48 ||
                (long)client.Right * client.Bottom > 16000000) return null;
            return ReadClient(window, client.Right, client.Bottom, delegate {
                int current;
                return stillAllowed() && GetWindowThreadProcessId(window, out current) != 0 && current == owner;
            }, PrintWindow, Recognize);
        }

        // PW_RENDERFULLCONTENT can return a uniform frame, or paint only a
        // narrow, solid stripe where the window touches the monitor edge.
        // Require a complete stripe, never a threshold based on dark pixels.
        static bool BlankClient(Bitmap image) {
            int center = image.GetPixel(image.Width / 2, image.Height / 2).ToArgb() & 0x00ffffff;
            var bits = image.LockBits(new Rectangle(0, 0, image.Width, image.Height), ImageLockMode.ReadOnly, image.PixelFormat);
            try {
                var row = new int[image.Width];
                int stripe = -1, count = 0, xMin = bits.Width, xMax = 0, yMin = bits.Height, yMax = 0;
                for (int y = 0; y < bits.Height; y++) {
                    Marshal.Copy(IntPtr.Add(bits.Scan0, y * bits.Stride), row, 0, row.Length);
                    for (int x = 0; x < bits.Width; x++) {
                        int rgb = row[x] & 0x00ffffff;
                        if (rgb == center) continue;
                        if (x >= 2 && x < bits.Width - 2 && y >= 2 && y < bits.Height - 2) return false;
                        if (stripe >= 0 && stripe != rgb) return false;
                        stripe = rgb;
                        count++;
                        xMin = Math.Min(xMin, x); xMax = Math.Max(xMax, x);
                        yMin = Math.Min(yMin, y); yMax = Math.Max(yMax, y);
                    }
                }
                if (count == 0) return true;
                int width = xMax - xMin + 1, height = yMax - yMin + 1;
                return count == width * height &&
                    ((width <= 2 && height == bits.Height && (xMin == 0 || xMax == bits.Width - 1)) ||
                     (height <= 2 && width == bits.Width && (yMin == 0 || yMax == bits.Height - 1)));
            } finally { image.UnlockBits(bits); }
        }

        internal static string ReadClient(IntPtr window, int width, int height, Func<bool> stillAllowed,
            Func<IntPtr, IntPtr, uint, bool> print, Func<Bitmap, string> recognize) {
            // PW_CLIENTONLY | PW_RENDERFULLCONTENT, then PW_CLIENTONLY on the same HWND.
            // Never repeat OCR, including on an empty result or a private page.
            foreach (uint flags in new uint[] { 3, 1 }) {
                using (var image = new Bitmap(width, height, PixelFormat.Format32bppRgb)) {
                    bool rendered;
                    using (var g = Graphics.FromImage(image)) {
                        var dc = g.GetHdc();
                        try {
                            if (!stillAllowed()) return null;
                            rendered = print(window, dc, flags);
                        } finally { g.ReleaseHdc(dc); }
                    }
                    if (!stillAllowed()) return null;
                    if (!BlankClient(image)) return rendered ? recognize(image) : null;
                }
            }
            return null;
        }

        internal static string Recognize(Bitmap image) {
            var language = OcrEngine.AvailableRecognizerLanguages.FirstOrDefault(
                l => l.LanguageTag.StartsWith("zh-Hans", StringComparison.OrdinalIgnoreCase));
            var engine = language == null ? OcrEngine.TryCreateFromUserProfileLanguages() : OcrEngine.TryCreateFromLanguage(language);
            if (engine == null) return null;
            double scale = Math.Min(1.0, Math.Min(2560.0, OcrEngine.MaxImageDimension) / Math.Max(image.Width, image.Height));
            int width = (int)(image.Width * scale), height = (int)(image.Height * scale);
            using (var scaled = new Bitmap(width, height, PixelFormat.Format32bppRgb)) {
                using (var g = Graphics.FromImage(scaled)) g.DrawImage(image, 0, 0, width, height);
                var bytes = new byte[width * height * 4];
                var data = scaled.LockBits(new Rectangle(0, 0, width, height), ImageLockMode.ReadOnly, scaled.PixelFormat);
                try { Marshal.Copy(data.Scan0, bytes, 0, bytes.Length); }
                finally { scaled.UnlockBits(data); }
                using (var writer = new DataWriter()) {
                    writer.WriteBytes(bytes);
                    using (var bitmap = SoftwareBitmap.CreateCopyFromBuffer(writer.DetachBuffer(),
                        BitmapPixelFormat.Bgra8, width, height, BitmapAlphaMode.Ignore)) {
                        var op = engine.RecognizeAsync(bitmap);
                        var clock = Stopwatch.StartNew();
                        while (op.Status == AsyncStatus.Started) {
                            if (clock.ElapsedMilliseconds > 5000) { op.Cancel(); return null; }
                            Thread.Sleep(8);
                        }
                        return op.GetResults().Text;
                    }
                }
            }
        }
    }
}

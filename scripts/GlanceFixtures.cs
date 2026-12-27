using System;
using System.Collections.Generic;
using System.Drawing;
using System.Linq;
using System.Runtime.InteropServices;
using System.Web.Script.Serialization;
using System.Windows.Forms;

namespace DshGlance {
    static class GlanceFixtures {
        // This fake never queries the real foreground, input, titles or background.
        sealed class Fake : ISource {
            public string Process = "Code";
            public string Caption = "项目设计 · 测试稿";
            public string Body = "Results\n  研究设计";
            public bool Switched, Changed, Unavailable, Transient;
            public int Titles, Reads, Lists, Samples;
            public readonly List<string> Others = new List<string> {
                "code", "QQ", "Weixin", "Telegram", "DeepSeek Harness", "desktop-pet",
                "Bitwarden", "OUTLOOK", "LockApp", "Teams", "DingTalk", "Chrome", "chrome", "WPS"
            };
            public int IdleSeconds() { Samples++; return 37; }
            public IntPtr Foreground() { return new IntPtr(Reads > 0 && Switched ? 2 : 1); }
            public string App(IntPtr w) { return w.ToInt32() == 1 ? Process : Others[w.ToInt32() - 2]; }
            public string Title(IntPtr w) {
                Check(w.ToInt32() == 1, "No background title");
                Titles++;
                return Changed && Reads > 0 ? "other document" : Caption;
            }
            public IEnumerable<IntPtr> Windows() {
                Lists++;
                return Enumerable.Range(1, Others.Count + 1).Select(i => new IntPtr(i));
            }
            public string Read(IntPtr w, Func<bool> stillAllowed) {
                Check(w.ToInt32() == 1, "No background OCR");
                if (Transient) {
                    string saved = Caption;
                    Caption = "密码";
                    bool allowed = stillAllowed();
                    Caption = saved;
                    if (!allowed) return null;
                }
                if (!stillAllowed()) return null;
                Reads++;
                if (Unavailable) throw new InvalidOperationException("private exception detail");
                return Body;
            }
        }

        static void Check(bool condition, string message) {
            if (!condition) throw new Exception(message);
        }
        static void Block(Dictionary<string, object> result) {
            Check((bool)result["blocked"] && (string)result["app"] == "" && !result.ContainsKey("title") &&
                !result.ContainsKey("text") && !((IEnumerable<string>)result["background"]).Any(), "Must suppress private data");
        }

        // Script the render results, but exercise the production pixel check,
        // window guards, exact PrintWindow flags and one-pass OCR policy.
        static void CaptureCase(string first, int stopAt, int attempts, int expectedOcr, string ocrText) {
            var window = new IntPtr(7);
            int checks = 0, prints = 0, reads = 0;
            var result = Desktop.ReadClient(window, 96, 64, () => ++checks != stopAt, (h, dc, flags) => {
                prints++;
                Check(h == window && flags == (prints == 1 ? 3u : 1u), "Only retry the original client area");
                using (var g = Graphics.FromHdc(dc)) {
                    g.Clear(first == "white" ? Color.White : Color.Black);
                    if (prints == 1 && first == "edge") g.FillRectangle(Brushes.White, 0, 0, 1, 64);
                    if (prints == 1 && first == "bottom") g.FillRectangle(Brushes.White, 0, 62, 96, 2);
                    if ((prints == 2 && first != "both blank") || first == "partial" || first == "content")
                        g.FillRectangle(Brushes.Red, 95, 63, 1, 1);
                }
                return prints == 2 || (first != "failed" && first != "partial");
            }, image => {
                reads++;
                Check(image.GetPixel(95, 63).R == 255, "Blank capture reached OCR");
                return ocrText;
            });
            Check(prints == attempts && reads == expectedOcr && result == (reads == 1 ? ocrText : null),
                "Unexpected capture or OCR retry: " + first + ", privacy check " + stopAt);
        }

        // PrintWindow skips invisible HWNDs. Keep our synthetic form completely
        // outside the virtual desktop, without activation or a taskbar button.
        sealed class Synthetic : Form {
            [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out int pid);
            [DllImport("user32.dll")] static extern IntPtr MonitorFromWindow(IntPtr h, uint flags);
            [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr after,
                int x, int y, int width, int height, uint flags);
            protected override CreateParams CreateParams {
                get {
                    var p = base.CreateParams;
                    p.ExStyle = (p.ExStyle | 0x08000080) & ~0x40000; // NOACTIVATE, TOOLWINDOW
                    return p;
                }
            }
            protected override void WndProc(ref Message message) {
                if ((message.Msg == 0x317 || message.Msg == 0x318) && message.WParam != IntPtr.Zero) {
                    using (var g = Graphics.FromHdc(message.WParam)) DrawSample(g);
                    message.Result = new IntPtr(1);
                    return;
                }
                base.WndProc(ref message);
            }
            protected override void OnPaint(PaintEventArgs e) { DrawSample(e.Graphics); }
            void DrawSample(Graphics g) {
                using (var font = new Font("Arial", 44, FontStyle.Bold)) {
                    g.Clear(Color.White);
                    g.DrawString("DESKTOP 7392", font, Brushes.Black, 18, 18);
                }
            }
            public void Verify() {
                FormBorderStyle = FormBorderStyle.None;
                ClientSize = new Size(640, 125);
                StartPosition = FormStartPosition.Manual;
                int left = SystemInformation.VirtualScreen.Left - 1024;
                Location = new Point(left, 0);
                var handle = Handle;
                Check(SetWindowPos(handle, new IntPtr(1), left, 0, 640, 125, 0x50), "Cannot show offscreen test HWND");
                Refresh();
                int owner;
                using (var process = System.Diagnostics.Process.GetCurrentProcess()) owner = process.Id;
                Func<bool> ownWindow = delegate {
                    int pid;
                    return handle != IntPtr.Zero && MonitorFromWindow(handle, 0) == IntPtr.Zero &&
                        GetWindowThreadProcessId(handle, out pid) != 0 && pid == owner;
                };
                Check(ownWindow(), "Invalid test window");
                int checks = 0;
                var text = new Desktop().Read(handle, () => { checks++; return ownWindow(); });
                Check(ownWindow() && text != null && text.Replace(" ", "").Contains("7392"),
                    "PrintWindow and OCR failed on the offscreen test window");
                Check(checks == 2 || checks == 4, "Missing before/after capture guards");
                Console.WriteLine("PrintWindow and Windows OCR passed on a synthetic HWND ({0} attempt(s)).", checks / 2);
            }
        }

        static void Main() {
            foreach (var first in new[] { "black", "white", "failed", "edge", "bottom" }) CaptureCase(first, 0, 2, 1, "text");
            CaptureCase("both blank", 0, 2, 0, null);
            CaptureCase("partial", 0, 1, 0, null);
            CaptureCase("content", 0, 1, 1, null);
            CaptureCase("content", 0, 1, 1, "密码");
            for (int stop = 1; stop <= 4; stop++) CaptureCase("black", stop, stop / 2, 0, null);
            var mock = new Fake();
            Block(Glance.Sample("title", mock));
            Block(Glance.Sample("bogus", mock));
            Check(mock.Samples == 0, "Unknown mode must not sample");
            var apps = Glance.Sample("apps", mock);
            Check(mock.Titles == 0 && mock.Reads == 0 && mock.Lists == 0, "Default mode accesses only foreground app");
            Check((string)apps["app"] == "Code" && (int)apps["idleSeconds"] == 37 &&
                !apps.ContainsKey("title") && !apps.ContainsKey("text"), "Minimal output");
            var all = Glance.Sample("apps-background", mock);
            Check(mock.Titles == 0 && mock.Reads == 0 && mock.Lists == 1, "Background is names only");
            Check(((IEnumerable<string>)all["background"]).SequenceEqual(new[] { "Chrome", "WPS" }), "Exclude, deduplicate");
            mock.Others.AddRange(Enumerable.Range(1, 20).Select(i => "Tool" + i));
            Check(((IEnumerable<string>)Glance.Sample("apps-background", mock)["background"]).Count() == 12, "Background cap");

            foreach (var privateApp in new[] { null, " ", @"C:\local\app", "DeepSeek Harness", "DSH", "QQNT",
                "WeChat", "Weixin", "DingTalk", "KeePass", "1Password", "CredentialUIBroker", "LogonUI", "mstsc", "Slack" }) {
                var hidden = new Fake { Process = privateApp };
                foreach (var mode in new[] { "apps", "apps-background", "read" }) Block(Glance.Sample(mode, hidden));
                Check(hidden.Titles == 0 && hidden.Reads == 0 && hidden.Lists == 0, "Never read protected apps");
            }
            foreach (var caption in new [] { "", "验证码", "隐身浏览", "INPRIVATE", "登录", "微信", "收银台", "密码", "API Key",
                "Web QQ", "Microsoft Teams", "Slack", "密\u200b码", "QQ聊天" }) {
                var hidden = new Fake { Caption = caption };
                Block(Glance.Sample("read", hidden));
                Check(hidden.Reads == 0, "Never OCR sensitive windows");
            }
            foreach (var body in new[] { "验 证 码", "动 态 码", "银行卡", "private key", "api key", "密码", "1234 5678 9012 3456",
                "test@site.example", "test @ site . example", new string('Z', 36) })
                Block(Glance.Sample("read", new Fake { Body = body }));
            var paragraph = "This is an example of a normal English sentence with multiple words.";
            Check((string)Glance.Sample("read", new Fake { Body = paragraph })["text"] == paragraph, "English prose");
            Block(Glance.Sample("read", new Fake { Switched = true }));
            Block(Glance.Sample("read", new Fake { Changed = true }));
            var transient = new Fake { Transient = true };
            Block(Glance.Sample("read", transient));
            Check(transient.Reads == 0, "Skip capture if sensitive window appears temporarily");
            Block(Glance.Sample("read", new Fake { Body = new string('中', 32769) }));
            var capped = Glance.Sample("read", new Fake {
                Caption = new string('甲', 180), Body = String.Concat(Enumerable.Repeat("甲 ", 1500))
            });
            Check(!capped.ContainsKey("title") && ((string)capped["text"]).Length == 1600, "OCR caps");
            var failed = Glance.Sample("read", new Fake { Unavailable = true });
            Check(failed.ContainsKey("error") && !failed.ContainsKey("text") &&
                !new JavaScriptSerializer().Serialize(failed).Contains("private exception"), "OCR error privacy");
            mock = new Fake();
            var read = Glance.Sample("read", mock);
            Check(mock.Lists == 0 && mock.Reads == 1 && !read.ContainsKey("title") &&
                (string)read["text"] == "Results 研究设计", "One-shot foreground OCR");
            using (var image = new Bitmap(640, 125))
            using (var g = Graphics.FromImage(image))
            using (var font = new Font("Arial", 44, FontStyle.Bold)) {
                g.Clear(Color.White);
                g.DrawString("DESKTOP 2026", font, Brushes.Black, 18, 18);
                var text = Desktop.Recognize(image);
                if (text == null) Console.WriteLine("Windows OCR language unavailable; verified fallback only.");
                else {
                    Check(text.Replace(" ", "").Contains("2026"), "Cannot read synthetic text");
                    Console.WriteLine("Windows OCR passed on synthetic bitmap.");
                    try {
                        using (var fixture = new Synthetic()) fixture.Verify();
                    } catch (Exception error) {
                        for (; error != null; error = error.InnerException)
                            Console.Error.WriteLine(error.GetType().Name + ": " + error.Message);
                        Environment.ExitCode = 1;
                        return;
                    }
                }
            }
            Console.WriteLine("Glance fixtures passed: consent modes, filtering, limits, stale windows and errors.");
        }
    }
}

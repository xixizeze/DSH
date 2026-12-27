using System;
using System.Collections.Generic;
using System.Globalization;
using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Media.Effects;
using System.Windows.Threading;

namespace DshPet {
    public sealed partial class PetWindow : Window {
        [StructLayout(LayoutKind.Sequential)]
        struct XY { public int x, y; }
        [StructLayout(LayoutKind.Sequential)]
        struct Area { public int left, top, right, bottom; }
        [StructLayout(LayoutKind.Sequential)]
        struct MonitorInfo { public int size; public Area screen, work; public uint flags; }
        [DllImport("user32.dll")] static extern IntPtr MonitorFromPoint(XY p, uint flags);
        [DllImport("user32.dll")] static extern bool GetMonitorInfo(IntPtr h, ref MonitorInfo info);
        [DllImport("user32.dll")] static extern bool GetCursorPos(out XY p);
        [DllImport("user32.dll")] static extern uint GetDoubleClickTime();

        readonly Action<object> emit;
        readonly Canvas surface = new Canvas();
        readonly PetArt art;
        readonly string petId, petName, signature, trick, reaction, wakeText, accent;
        readonly int slot;
        readonly Grid handle = new Grid { Background = Brushes.Transparent, Cursor = Cursors.Hand };
        readonly DispatcherTimer pulse = new DispatcherTimer();
        readonly System.Diagnostics.Stopwatch clock = System.Diagnostics.Stopwatch.StartNew();
        readonly Border bubble = new Border();
        readonly TextBlock hint = new TextBlock();
        readonly TextBlock countdown = new TextBlock();
        readonly Border timerBadge = new Border();
        readonly string[] touches;
        Border chat;
        string mood = "idle", flash = "", leader = "", model = "";
        double size = 148, x, y, dx = 1, dy = 1;
        bool initialized, anchored, calm, sleeping, busy, chatting, dragging, pressed, skipTap;
        int focus, touch;
        XY grab;
        double startX, startY;
        long until, lastTouch, pendingTap;
        long replyUntil;
        string replyMood;
        static readonly string[] XiaolanTouches = { "happy", "shy", "praise", "pout", "hello" };

        public PetWindow(string id, Action<object> emit) {
            petId = id;
            art = new PetArt(id);
            switch (id) {
                case "cat":
                    petName = "耄耋"; slot = 2; accent = "#A45528"; signature = "hiss";
                    trick = "哈一口气"; reaction = "哈——！……没凶你，练声呢。";
                    wakeText = "谁！哦，是你。再摸一下。";
                    touches = new[] { reaction, "手别停。对，就这儿。", "让我想想，刚才是要干什么来着？", "呼噜呼噜……", "再挠一下，我就把键盘还你。" };
                    break;
                case "penguin":
                    petName = "咕咕嘎嘎"; slot = 1; accent = "#595678"; signature = "waddle";
                    trick = "摇摆两步"; reaction = "咕咕。嘎嘎。左脚。还是左脚。";
                    wakeText = "我刚才站着睡着了？";
                    touches = new[] { reaction, "嗯。刚刚那一步，算运动了。", "盯——", "我没卡。正在酝酿下一步。", "咕。今天的鱼呢？" };
                    break;
                case "deepseek":
                    petName = "小澜"; slot = 0; accent = "#275BBF"; signature = "smug";
                    trick = "举手抢答"; reaction = "这题我会！……你先说题目。";
                    wakeText = "醒啦，刚才梦到一整片星海。";
                    touches = new[] { "小鲸鱼也想抱抱你。", "好痒……发箍都要歪啦。", "今天的你，值得两只手一起点赞！", "再摸就要变成河豚啦。", "我在呢，想聊点什么？" };
                    break;
                default: throw new ArgumentException("Unknown pet");
            }
            this.emit = emit;
            WindowStyle = WindowStyle.None;
            WindowStartupLocation = WindowStartupLocation.Manual;
            ResizeMode = ResizeMode.NoResize;
            AllowsTransparency = true;
            Background = Brushes.Transparent;
            ShowInTaskbar = false;
            ShowActivated = false;
            Topmost = true;
            Title = petName + " · 桌面伙伴";
            FontFamily = new FontFamily("Microsoft YaHei UI");
            UseLayoutRounding = true;
            TextOptions.SetTextFormattingMode(this, TextFormattingMode.Display);
            Content = surface;
            handle.Children.Add(art);
            surface.Children.Add(handle);
            hint.Foreground = Ink("#254965");
            hint.FontSize = 13;
            hint.TextWrapping = TextWrapping.Wrap;
            hint.LineHeight = 21;
            hint.MaxWidth = 200;
            hint.MaxHeight = 84;
            hint.TextTrimming = TextTrimming.CharacterEllipsis;
            bubble.Child = hint;
            bubble.Padding = new Thickness(15, 9, 15, 10);
            bubble.Background = Ink("#FAFDFF");
            bubble.BorderBrush = Ink("#CDE8F7");
            bubble.BorderThickness = new Thickness(1);
            bubble.Effect = Shadow();
            surface.Children.Add(bubble);
            countdown.FontSize = 12;
            countdown.FontWeight = FontWeights.SemiBold;
            countdown.Foreground = Brushes.White;
            timerBadge.Child = countdown;
            timerBadge.Padding = new Thickness(11, 3, 11, 4);
            timerBadge.CornerRadius = new CornerRadius(13);
            timerBadge.Background = Ink(accent);
            timerBadge.IsHitTestVisible = false;
            surface.Children.Add(timerBadge);
            chat = BuildChat();
            surface.Children.Add(chat);
            handle.MouseLeftButtonDown += Press;
            handle.MouseMove += MovePet;
            handle.MouseLeftButtonUp += Release;
            handle.LostMouseCapture += delegate { if (pressed) EndDrag(); };
            handle.MouseRightButtonUp += delegate { ShowMenu(); };
            bubble.MouseRightButtonUp += delegate { ShowMenu(); };
            bubble.MouseLeftButtonUp += delegate { Dismiss(); };
            PreviewKeyDown += delegate(object s, KeyEventArgs e) {
                if (e.Key == Key.Escape && chatting) { SetChat(false); e.Handled = true; }
            };
            SourceInitialized += delegate {
                var source = (HwndSource)PresentationSource.FromVisual(this);
                source.AddHook(WindowMessage);
                ApplyDpi(source.CompositionTarget.TransformToDevice);
                ArrangePet();
            };
            Loaded += delegate { pulse.Start(); Tick(); };
            Closed += delegate { pulse.Stop(); };
            pulse.Interval = TimeSpan.FromMilliseconds(100);
            pulse.Tick += delegate { Tick(); };
            // Establish DPI before the window has an HWND, including for off-screen rendering.
            var dpi = VisualTreeHelper.GetDpi(this);
            dx = dpi.DpiScaleX;
            dy = dpi.DpiScaleY;
            Notice("我是" + petName + "。双击聊天，右键可以让我" + trick + "。", id == "deepseek" ? "hello" : signature, 6400);
        }

        IntPtr WindowMessage(IntPtr hwnd, int msg, IntPtr w, IntPtr l, ref bool handled) {
            // Monitor topology, taskbar work area or per-monitor DPI changed.
            if (msg == 0x007E || msg == 0x001A || msg == 0x02E0) {
                Dispatcher.BeginInvoke(new Action(delegate {
                    var s = PresentationSource.FromVisual(this);
                    if (s == null || s.CompositionTarget == null) return;
                    ApplyDpi(s.CompositionTarget.TransformToDevice);
                    ArrangePet();
                }));
            }
            return IntPtr.Zero;
        }

        void ApplyDpi(Matrix transform) {
            dx = transform.M11;
            dy = transform.M22;
        }

        static double Clamp(double n, double lo, double hi) { return Math.Max(lo, Math.Min(hi, n)); }

        // Always keep the same art anchor in screen pixels. Only the overlay's
        // bounds move when a bubble arrives or a conversation opens.
        void ArrangePet() {
            var point = new XY { x = (int)(x + size * dx / 2), y = (int)(y + size * dy / 2) };
            var info = new MonitorInfo { size = Marshal.SizeOf(typeof(MonitorInfo)) };
            if (!GetMonitorInfo(MonitorFromPoint(anchored ? point : new XY(), anchored ? 2u : 1u), ref info)) return;
            var work = info.work;
            if (!anchored) {
                // Reserve one slot per character so starting order does not matter.
                double spacing = Math.Min(234, Math.Max(0, ((work.right - work.left) / dx - size - 28) * .5));
                x = work.right - (size + 28 + slot * spacing) * dx;
                y = work.bottom - (size + 14) * dy;
                anchored = true;
            }
            x = Clamp(x, work.left, work.right - size * dx);
            y = Clamp(y, work.top, work.bottom - size * dy);
            var a = new Rect(work.left / dx, work.top / dy,
                (work.right - work.left) / dx, (work.bottom - work.top) / dy);
            var pet = new Rect(x / dx, y / dy, size, size);
            Rect outer = pet;
            handle.Width = handle.Height = size;
            chat.Visibility = chatting ? Visibility.Visible : Visibility.Collapsed;
            bubble.Visibility = until > 0 && !chatting && !dragging ? Visibility.Visible : Visibility.Collapsed;
            timerBadge.Visibility = focus > 0 ? Visibility.Visible : Visibility.Collapsed;
            var panel = chatting ? chat : bubble;
            Rect card = Rect.Empty;
            if (panel.Visibility == Visibility.Visible) {
                var spaceAbove = pet.Top - a.Top;
                var spaceBelow = a.Bottom - pet.Bottom;
                bool above = spaceAbove >= spaceBelow;
                double room = Math.Max(spaceAbove, spaceBelow) - 14;
                if (chatting) {
                    chat.Width = Math.Min(344, Math.Max(240, a.Width - 28));
                    chat.Height = Math.Min(416, Math.Max(260, room));
                } else {
                    bubble.CornerRadius = above ? new CornerRadius(17, 17, 6, 17) : new CornerRadius(17, 6, 17, 17);
                }
                panel.Measure(new Size(chatting ? chat.Width : 232, Double.PositiveInfinity));
                var p = panel.DesiredSize;
                double scale = Math.Min(1, Math.Min((a.Width - 28) / p.Width, room / p.Height));
                scale = Math.Max(0.1, scale);
                panel.RenderTransform = scale < 1 ? new ScaleTransform(scale, scale) : Transform.Identity;
                double cw = p.Width * scale, ch = p.Height * scale;
                card = new Rect(Clamp(pet.Left + size / 2 - cw / 2, a.Left + 14, a.Right - cw - 14),
                    above ? pet.Top - ch : pet.Bottom, cw, ch);
                outer.Union(Rect.Inflate(card, 14, 14));
            }
            Left = outer.Left;
            Top = outer.Top;
            Width = surface.Width = outer.Width;
            Height = surface.Height = outer.Height;
            Canvas.SetLeft(handle, pet.X - outer.Left);
            Canvas.SetTop(handle, pet.Y - outer.Top);
            if (!card.IsEmpty) {
                Canvas.SetLeft(panel, card.Left - outer.Left);
                Canvas.SetTop(panel, card.Top - outer.Top);
            }
            if (focus > 0) {
                timerBadge.Measure(new Size(Double.PositiveInfinity, Double.PositiveInfinity));
                Canvas.SetLeft(timerBadge, pet.Left - outer.Left + (size - timerBadge.DesiredSize.Width) / 2);
                Canvas.SetTop(timerBadge, pet.Bottom - outer.Top - timerBadge.DesiredSize.Height);
            }
            // Leave the shoes and skirt visible above the countdown at small sizes.
            if (petId == "deepseek")
                art.Margin = new Thickness(0, 0, 0, focus > 0 ? timerBadge.DesiredSize.Height : 0);
        }

        void Press(object sender, MouseButtonEventArgs e) {
            if (!GetCursorPos(out grab)) return;
            lastTouch = clock.ElapsedMilliseconds;
            pendingTap = 0;
            skipTap = e.ClickCount == 2;
            startX = x; startY = y;
            pressed = handle.CaptureMouse();
            e.Handled = true;
        }

        void MovePet(object sender, MouseEventArgs e) {
            XY p;
            if (!pressed || e.LeftButton != MouseButtonState.Pressed || !GetCursorPos(out p)) return;
            if (!dragging && Math.Abs(p.x - grab.x) < SystemParameters.MinimumHorizontalDragDistance * dx
                && Math.Abs(p.y - grab.y) < SystemParameters.MinimumVerticalDragDistance * dy) return;
            dragging = true;
            x = startX + p.x - grab.x;
            y = startY + p.y - grab.y;
            ArrangePet();
        }

        void EndDrag() {
            pressed = false;
            handle.ReleaseMouseCapture();
            if (dragging) {
                dragging = false;
                ArrangePet();
                emit(new { type = "position", x, y });
            }
        }

        void Release(object sender, MouseButtonEventArgs e) {
            if (!pressed) return;
            bool tap = !dragging;
            EndDrag();
            if (tap && skipTap) SetChat(!chatting);
            else if (tap) pendingTap = clock.ElapsedMilliseconds + GetDoubleClickTime();
            e.Handled = true;
        }

        void Notice(string text, string expression, int duration) {
            hint.Text = text;
            // A previously measured bubble can be reused in the same dispatcher tick.
            // Propagate the text's new size before calculating the window bounds.
            hint.InvalidateMeasure();
            bubble.InvalidateMeasure();
            until = clock.ElapsedMilliseconds + duration;
            flash = expression;
            if (chatting) RefreshChat();
            ArrangePet();
            Tick();
        }

        void Dismiss() {
            until = 0;
            flash = "";
            if (chatting) RefreshChat();
            ArrangePet();
        }

        void Wake() {
            lastTouch = clock.ElapsedMilliseconds;
            if (sleeping) {
                sleeping = false;
                emit(new { type = "sleep", enabled = false });
            }
        }

        void Perform() {
            Wake();
            Notice(reaction, signature, 3900);
        }

        void TurnAround() {
            Wake();
            Notice("转一圈，看看我的鲸尾！", "turn", 2850);
        }

        void OfferTea() {
            Wake();
            Notice("茶还有点烫，慢慢喝。", "break", 3900);
        }

        void PetHead() {
            bool wake = sleeping;
            Wake();
            int index = touch;
            if (!wake) touch = (touch + 1) % touches.Length;
            string pose = wake ? "happy" : petId == "deepseek" ? XiaolanTouches[index]
                : index == 0 ? signature : index == 2 ? "thinking" : index == 4 ? "listening" : "happy";
            Notice(wake ? wakeText : touches[index], pose, 3900);
        }

        void Tick() {
            var now = clock.ElapsedMilliseconds;
            UpdateCountdown(now);
            RemoveTemporary(now);
            if (pendingTap > 0 && now >= pendingTap) {
                pendingTap = 0;
                PetHead();
                return;
            }
            if (until > 0 && now >= until) Dismiss();
            string leisure = LeisurePose(now);
            // Occasionally break the idle pose without interrupting with a bubble.
            long idle = now - lastTouch;
            bool play = !calm && CanRelax() && idle > 15000 && (idle + slot * 8500) % 43000 < 2450;
            var trickPose = petId == "deepseek" && (idle / 43000) % 2 == 1 ? "turn" : signature;
            var expression = dragging ? "drag" : sleeping ? "sleep" : busy ? "thinking" :
                flash != "" ? flash : leisure != null ? leisure :
                chatting && now < replyUntil ? replyMood :
                chatting && petId == "deepseek" && input.Text.Length > 0 && mood == "idle" ? "listening" :
                focus > 0 && mood == "idle" ? "focus" : play ? trickPose : mood;
            XY cursor;
            if (petId == "deepseek") {
                // Glance towards a pointer just beside the pet. Returning to the
                // main pose takes priority when typing, in focus or in calm mode.
                if (expression == "idle" && !chatting && !calm && GetCursorPos(out cursor)) {
                    double relative = (cursor.x - x) / (size * dx);
                    if (Math.Abs((cursor.y - y) / (size * dy) - .5) < .6) {
                        if (relative > -.65 && relative < .08) expression = "left";
                        else if (relative > .92 && relative < 1.65) expression = "right";
                    }
                }
                art.Pose(expression, 0, 0, calm);
                return;
            }
            GetCursorPos(out cursor);
            art.Pose(expression, Clamp((cursor.x - x - size * .43 * dx) / (230 * dx), -1, 1),
                Clamp((cursor.y - y - size * .54 * dy) / (180 * dy), -1, 1), calm);
        }

        static T Value<T>(Dictionary<string, object> data, string key, T fallback) {
            object raw;
            if (!data.TryGetValue(key, out raw) || raw == null) return fallback;
            return (T)Convert.ChangeType(raw, typeof(T), CultureInfo.InvariantCulture);
        }

        public void Receive(Dictionary<string, object> data) {
            if (!Dispatcher.CheckAccess()) { Dispatcher.BeginInvoke(new Action(() => Receive(data))); return; }
            switch (Value(data, "type", "")) {
                case "state":
                    if (!initialized && data.ContainsKey("x") && data.ContainsKey("y")) {
                        x = Value(data, "x", x); y = Value(data, "y", y);
                        anchored = true;
                    }
                    initialized = true;
                    size = Clamp(Value(data, "size", size), 100, 220);
                    Topmost = Value(data, "topmost", Topmost);
                    calm = Value(data, "calm", calm);
                    SetLeisure(Value(data, "idleMode", idleMode), Value(data, "idleMinutes", idleMinutes));
                    sleeping = Value(data, "sleeping", sleeping);
                    focus = Value(data, "focusSeconds", focus);
                    ApplyChatState(Value(data, "sharedChat", sharedChat), Value(data, "chatKey", chatKey));
                    busy = Value(data, "busy", busy);
                    leader = Value(data, "leader", leader);
                    model = Value(data, "model", model);
                    mood = Value(data, "mood", mood);
                    countdown.Text = String.Format("专注  {0:00}:{1:00}", focus / 60, focus % 60);
                    if ((sleeping || busy || (mood != "idle" && (flash == signature || flash == "hello" || flash == "turn"))) && until > 0) Dismiss();
                    RefreshChat();
                    ArrangePet();
                    Tick();
                    break;
                case "home":
                    anchored = false;
                    ArrangePet();
                    emit(new { type = "position", x, y });
                    break;
                case "bubble":
                    Notice(Value(data, "text", ""), Value(data, "mood", "done"), 7500);
                    break;
                case "history":
                    ReplaceHistory(data);
                    break;
                case "screen-countdown":
                    if (!sharedChat || !chatting || !busy || chatKey.Length == 0 ||
                        Value(data, "chatKey", "") != chatKey) break;
                    long now = clock.ElapsedMilliseconds;
                    screenDeadline = now + Math.Min(3, Math.Max(0, Value(data, "seconds", 0))) * 1000;
                    UpdateCountdown(now);
                    break;
                case "forget-screen":
                    if (sharedChat && chatKey.Length > 0 && Value(data, "chatKey", "") == chatKey)
                        RemoveTemporary(long.MaxValue);
                    break;
                case "reply":
                    if (Value(data, "chatKey", "") != chatKey || (sharedChat && chatKey.Length == 0)) break;
                    EndCountdown();
                    bool error = Value(data, "error", false);
                    string response = Value(data, "text", "");
                    bool ephemeral = Value(data, "ephemeral", false);
                    busy = false;
                    if (ephemeral) ShowTemporary(response, error, Value(data, "expiresInMs", 120000));
                    else if (chatting && pendingQuestion != null && Value(data, "retry", false) && input.Text.Length == 0) {
                        input.Text = pendingQuestion;
                        input.CaretIndex = input.Text.Length;
                    }
                    pendingQuestion = null;
                    pendingBubble = null;
                    bool hasText = !String.IsNullOrWhiteSpace(response);
                    if (!ephemeral && hasText && (!sharedChat || chatting)) AddMessage(response, false, error);
                    RefreshChat();
                    if (!hasText || (ephemeral && !chatting)) break;
                    if (chatting && petId == "deepseek" && !sleeping) {
                        replyMood = error ? "error" : "speaking";
                        replyUntil = clock.ElapsedMilliseconds + 2450;
                        Tick();
                    }
                    if (!chatting && !sleeping)
                        Notice(error ? "回复遇到了问题，双击查看。" : "有新回复啦，双击查看。", error ? "error" : "done", 6200);
                    break;
                case "clear":
                    if (data.ContainsKey("chatKey") && Value(data, "chatKey", "") != chatKey) break;
                    ResetChat();
                    RefreshChat();
                    break;
            }
        }
    }
}

using System;
using System.Collections.Generic;
using System.IO;
using System.Web.Script.Serialization;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Media.Imaging;

namespace DshPet {
    static class PetFixtures {
        internal static void Check(bool ok, string reason) {
            if (!ok) throw new InvalidOperationException(reason);
        }

        internal static void Render(FrameworkElement visual, string name, int scale) {
            // Match WPF's text rasterization density to the exported image.
            VisualTreeHelper.SetRootDpi(visual, new DpiScale(scale, scale));
            var bounds = new Size(visual.Width, visual.Height);
            visual.Measure(bounds);
            visual.Arrange(new Rect(bounds));
            visual.UpdateLayout();
            int width = (int)Math.Ceiling(bounds.Width * scale);
            int height = (int)Math.Ceiling(bounds.Height * scale);
            var bitmap = new RenderTargetBitmap(width, height, 96 * scale, 96 * scale, PixelFormats.Pbgra32);
            bitmap.Render(visual);
            var pixels = new byte[width * height * 4];
            bitmap.CopyPixels(pixels, width * 4, 0);
            int visible = 0;
            for (int i = 3; i < pixels.Length; i += 4) if (pixels[i] > 128) visible++;
            Check(visible > width * height / 12 && pixels[3] == 0, "Empty or opaque image: " + name);
            var png = new PngBitmapEncoder();
            png.Frames.Add(BitmapFrame.Create(bitmap));
            using (var file = File.Create(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, name))) png.Save(file);
        }

        static string Signature(string id) {
            return id == "cat" ? "hiss" : id == "penguin" ? "waddle" : "smug";
        }

        static void CheckFrames(string id) {
            const int n = 100;
            var art = new PetArt(id) { Width = n, Height = n };
            var bounds = new Size(n, n);
            art.Measure(bounds);
            art.Arrange(new Rect(bounds));
            var bitmap = new RenderTargetBitmap(n, n, 96, 96, PixelFormats.Pbgra32);
            var pixels = new byte[n * n * 4];
            var moods = new List<string> { "idle", "happy", "sleep", "focus", "working", "thinking", "listening",
                "speaking", "done", "attention", "error", "drag", Signature(id) };
            if (id == "deepseek") {
                var unique = new HashSet<BitmapSource>();
                foreach (string name in Xiaolan.Names) {
                    var img = Xiaolan.Frame(name).Image;
                    Check(img.IsFrozen && img.PixelWidth == 512 && img.PixelHeight == 512, "Invalid sprite " + name);
                    Check(unique.Add(img) && Xiaolan.Frame(name).Image == img, "Missing or uncached sprite " + name);
                    if (!moods.Contains(name)) moods.Add(name);
                }
                Check(unique.Count == 24 && moods.Count == 24, "Incomplete Xiaolan manifest");
                moods.Add("turn");
                var sequence = new[] { "left", "step-left", "back", "step-right", "right", "hello" };
                for (int i=0; i<sequence.Length; i++)
                    Check(Xiaolan.Pose("turn", i*.38 + .1, false) == sequence[i], "Incorrect turn sequence");
                Check(Xiaolan.Pose("idle", 3.2, false) == "eyes-closed" && Xiaolan.Pose("idle", 3.4, false) == "idle",
                    "Blink missing");
                Check(Xiaolan.Pose("idle", 3.2, true) == "idle" && Xiaolan.Pose("turn", 1.0, true) == "hello",
                    "Reduced motion must suppress automatic pose changes");
            }
            moods.Add("game");
            foreach (var mood in moods) for (int frame = 0; frame < 48; frame++) {
                art.Pose(mood, Math.Sin(frame), Math.Cos(frame), false);
                art.FreezeFrame(frame * (mood == "game" ? .227 : .179));
                art.UpdateLayout();
                bitmap.Clear();
                bitmap.Render(art);
                bitmap.CopyPixels(pixels, n * 4, 0);
                int opaque = 0;
                for (int i = 0; i < n * n; i++) {
                    byte alpha = pixels[i * 4 + 3];
                    if (alpha > 200) opaque++;
                    if (alpha > 8 && (i % n == 0 || i % n == n - 1 || i / n == 0 || i / n == n - 1))
                        throw new Exception(id + " " + mood + " clipped frame " + frame + " at " + (i % n) + "," + (i / n));
                }
                Check(opaque > (mood == "game" ? 760 : 1200), "Missing art on " + id + "/" + mood);
            }
            Console.WriteLine(id + " passed " + moods.Count * 48 + " frames at 100 px.");
        }

        [STAThread]
        static int Main(string[] args) {
            try {
                // Keep previews independent of the current cursor and animation time.
                var ids = new[] { "cat", "penguin", "deepseek" };
                foreach (var id in ids) {
                    var art = new PetArt(id) { Width = 364, Height = 364 };
                    art.Pose(id == "deepseek" ? "hello" : "idle", -.16, -.08, false);
                    art.FreezeFrame(.55);
                    Render(art, "desktop-pet-" + id + ".png", 1);
                    if (args.Length == 1 && args[0] == "--test") {
                        art.Pose("game", 0, 0, false);
                        art.FreezeFrame(5.6);
                        Render(art, "pet-game-" + id + ".png", 1);
                    }
                }
                if (args.Length == 1 && args[0] == "--test") {
                    foreach (var id in ids) CheckFrames(id);
                    var app = new Application();
                    foreach (var id in ids) PetWindow.ExerciseOffline(id);
                    app.Shutdown();
                    Console.WriteLine("Desktop pet WPF fixtures passed (off-screen).");
                }
                return 0;
            } catch (Exception ex) {
                Console.Error.WriteLine(ex);
                return 1;
            }
        }
    }

    // Test-only access to the real controls. This partial is never linked into
    // desktop-pet.exe. All host messages and replies are local fixture data.
    public sealed partial class PetWindow {
        static readonly JavaScriptSerializer codec = new JavaScriptSerializer();

        static Dictionary<string, object> Packet(object data) {
            return codec.Deserialize<Dictionary<string, object>>(codec.Serialize(data));
        }

        internal static void ExerciseOffline(string id) {
            var events = new Queue<Dictionary<string, object>>();
            var pet = new PetWindow(id, data => events.Enqueue(Packet(data)));
            pet.ExerciseControls(events);
            PetFixtures.Check(!pet.IsVisible && new WindowInteropHelper(pet).Handle == IntPtr.Zero,
                "Fixture must not create a desktop window");
        }

        static void Click(Button button) {
            PetFixtures.Check(button.IsEnabled, "Button unexpectedly disabled");
            button.RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
        }

        void ExerciseControls(Queue<Dictionary<string, object>> events) {
            Action<object> receive = data => Receive(Packet(data));
            Func<string, Dictionary<string, object>> expect = type => {
                var item = events.Dequeue();
                PetFixtures.Check((string)item["type"] == type, "Expected " + type);
                return item;
            };
            Action<bool> chatEvent = open => {
                var packet = expect("chat");
                PetFixtures.Check((bool)packet["open"] == open && (string)packet["chatKey"] == chatKey,
                    "Incorrect chat subscription");
            };
            Action<string, string> turn = (question, reply) => {
                input.Text = " " + question + " ";
                Click(send);
                PetFixtures.Check((string)expect("ask")["text"] == question && input.Text == ""
                    && busy && !clear.IsEnabled, "Question failed to enter generation");
                receive(new { type = "reply", text = reply });
                PetFixtures.Check(!busy && clear.IsEnabled, "Reply failed to finish generation");
            };
            receive(new { type = "state", leader = "主代理", model = "DeepSeek", topmost = false,
                size = 148, sleeping = false, focusSeconds = 0, busy = false, mood = "idle" });
            PetFixtures.Check(AllowsTransparency && !ShowInTaskbar && !Topmost && !ShowActivated
                && WindowStyle == WindowStyle.None, "Unexpected desktop chrome");
            PetFixtures.Check(bubble.Visibility == Visibility.Visible && input.MaxLength == 2000, "Startup state");
            double anchorX = Left + Canvas.GetLeft(handle), anchorY = Top + Canvas.GetTop(handle);
            if (petId == "deepseek") {
                PetFixtures.Check(flash == "hello", "Xiaolan did not wave at startup");
                foreach (var expected in new[] { "happy", "shy", "praise", "pout", "hello" }) {
                    PetHead();
                    PetFixtures.Check(flash == expected, "Unexpected touch reaction");
                }
                TurnAround();
                PetFixtures.Check(flash == "turn", "Turn not wired");
                OfferTea();
                PetFixtures.Check(flash == "break", "Tea not wired");
            }
            Perform();
            PetFixtures.Check(flash == signature && hint.Text == reaction && Title.StartsWith(petName),
                "Wrong character response");
            SetChat(true);
            chatEvent(true);
            PetFixtures.Check(chat.Visibility == Visibility.Visible && bubble.Visibility == Visibility.Collapsed
                && Math.Abs(Left + Canvas.GetLeft(handle) - anchorX) < 1
                && Math.Abs(Top + Canvas.GetTop(handle) - anchorY) < 1, "Opening chat moved the art");
            input.Text = "   ";
            Click(send);
            PetFixtures.Check(events.Count == 0 && !busy, "Empty question should be ignored");
            turn("论文写到结果这段，卡住了。", "先挑一张图吧。如果只能说一句，你会怎么描述它？");
            turn("缺陷越深，温差信号出现得越晚。", "这句就能做开头。再挑两个深度，把各自的时间写在旁边。");
            if (petId == "deepseek") PetFixtures.Check(replyMood == "speaking" && replyUntil > 0, "Chat did not animate");
            PetFixtures.Check(messages.Children.Count == 4, "Conversation history dropped a turn");
            art.Pose("happy", 0, 0, false);
            art.FreezeFrame(.62);
            PetFixtures.Render(surface, "pet-chat-" + petId + ".png", 2);

            input.Text = "取消这次测试";
            Click(send);
            expect("ask");
            Click(send);
            expect("cancel");
            SetChat(false);
            chatEvent(false);
            const string privateText = "这段回复只能出现在聊天里";
            receive(new { type = "reply", text = privateText, error = true });
            PetFixtures.Check(!busy && chat.Visibility == Visibility.Collapsed
                && bubble.Visibility == Visibility.Visible && !hint.Text.Contains(privateText),
                "A collapsed notification exposed the chat reply");
            SetChat(true);
            chatEvent(true);
            input.Text = "未发送的草稿";
            Click(clear);
            expect("clear");
            receive(new { type = "clear" });
            PetFixtures.Check(messages.Children.Count == 0 && input.Text == "" && !clear.IsEnabled, "Clear chat");
            SetChat(false);
            chatEvent(false);
            receive(new { type = "state", sleeping = true, topmost = true, calm = true });
            SetChat(true);
            PetFixtures.Check(!(bool)expect("sleep")["enabled"] && !sleeping && Topmost && calm, "Wake on chat");
            chatEvent(true);
            SetChat(false);
            chatEvent(false);
            receive(new { type = "home" });
            var position = expect("position");
            PetFixtures.Check(Convert.ToDouble(position["x"]) == x && Convert.ToDouble(position["y"]) == y,
                "Home should report the saved screen coordinates");
            receive(new { type = "state", focusSeconds = 1500, calm = false });
            receive(new { type = "bubble", text = "先写这一段吧。到点了，我会提醒你伸伸腰。", mood = "focus" });
            receive(new { type = "state", focusSeconds = 1499 });
            PetFixtures.Check(timerBadge.Visibility == Visibility.Visible && countdown.Text.Contains("24:59")
                && bubble.Visibility == Visibility.Visible, "Focus reminder or timer missing");
            art.Pose("focus", -.24, -.3, false);
            art.FreezeFrame(.53);
            PetFixtures.Render(surface, "pet-focus-" + petId + ".png", 2);
            if (petId == "deepseek")
                PetFixtures.Check(art.ActualHeight + timerBadge.DesiredSize.Height <= size + 1, "Timer overlaps Xiaolan");
            PetFixtures.Check(hint.ActualHeight >= 40 && Canvas.GetLeft(bubble) + bubble.ActualWidth <= surface.Width
                && Canvas.GetTop(bubble) + bubble.ActualHeight <= Canvas.GetTop(handle) + 1, "Wrapped bubble clipped");
            receive(new { type = "state", focusSeconds = 0 });
            PetFixtures.Check(timerBadge.Visibility == Visibility.Collapsed && events.Count == 0, "Focus cleanup");
            Dismiss();
            PetFixtures.Check(idleMode == "keep" && LeisurePose(lastTouch+180001) == "sleep", "Legacy doze changed");
            SetGame(true);
            PetFixtures.Check(LeisurePose(clock.ElapsedMilliseconds) == "game" &&
                LeisurePose(gameUntil) == null, "One-shot game did not finish");
            SetGame(false);
            PetFixtures.Check(gameUntil == 0, "Stopping an expired game restarted it");
            SetGame(true);
            receive(new { type = "state", focusSeconds = 20 });
            PetFixtures.Check(gameUntil == 0 && !CanRelax(), "Focus did not interrupt game");
            receive(new { type = "state", focusSeconds = 0, idleMode = "nap", idleMinutes = 1 });
            PetFixtures.Check(idleMinutes == 1 && AwayPose(60001,true) == "sleep" && !sleeping &&
                AwayPose(60002,false) == null, "Automatic nap did not wake on new input");
            receive(new { type = "state", idleMode = "play" });
            PetFixtures.Check(AwayPose(61000,true) == "game" && AwayPose(61000+PetArt.GameDuration,true) == "idle"
                && AwayPose(nextRound,true) == "game" && AwayPose(nextRound+1,false) == null, "Play/rest cycle");
            receive(new { type = "state", calm = true });
            SetGame(true);
            PetFixtures.Check(AwayPose(61000,true) == null && gameUntil == 0, "Calm mode animated");
            receive(new { type = "state", idleMode = "auto" });
            PetFixtures.Check(AwayPose(62000,true) == "sleep", "Calm auto should nap");
            receive(new { type = "state", calm = false, sleeping = true });
            SetGame(true);
            PetFixtures.Check(sleeping && gameUntil == 0 && !CanRelax(), "Game overrode manual sleep");
            receive(new { type = "state", sleeping = false, mood = "working" });
            PetFixtures.Check(!CanRelax() && events.Count == 0, "Game interrupted work or sent input data");

            receive(new { type = "state", mood = "idle", sharedChat = true, chatKey = "shared-a", leader = "科研伙伴" });
            var snapshot = new { type = "history", chatKey = "shared-a", turns = new object[] {
                new { transcript = "我们上次说到哪里？", reply = "说到比较不同深度的热响应。" },
                new { transcript = "再说一遍", reply = "比较", interrupted = true }
            } };
            receive(snapshot);
            PetFixtures.Check(messages.Children.Count == 0, "Hidden chat accepted history");
            SetChat(true);
            chatEvent(true);
            receive(snapshot);
            receive(snapshot);
            Func<int, string> message = i => ((TextBox)((Border)messages.Children[i]).Child).Text;
            PetFixtures.Check(messages.Children.Count == 4 && message(0) == "我们上次说到哪里？" &&
                message(3).Contains("已中断") && !clear.IsEnabled && clear.Visibility == Visibility.Collapsed &&
                chatTitle.Text.Contains("共享") && chatTitle.Text.Contains("保存"), "Invalid shared chat header/history");
            clear.RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
            PetFixtures.Check(events.Count == 0, "Shared chat exposed a delete action");
            input.Text = "我下一步该做什么？";
            input.Select(1,3);
            receive(snapshot);
            PetFixtures.Check(input.SelectedText == "下一步", "Refreshing history changed the draft selection");
            PetFixtures.Render(surface, "pet-shared-" + petId + ".png", 2);
            Click(send);
            var ask = expect("ask");
            PetFixtures.Check((string)ask["chatKey"] == "shared-a" && busy && messages.Children.Count == 5,
                "Shared question must be bound to its chat");
            receive(snapshot);
            receive(new { type = "reply", chatKey = "old", text = privateText });
            PetFixtures.Check(busy && messages.Children.Count == 5 && message(4) == (string)ask["text"],
                "Late history/reply lost the pending question");
            receive(new { type = "reply", chatKey = "shared-a", text = "先画图。" });
            PetFixtures.Check(!busy && messages.Children.Count == 6, "Shared reply missing");
            input.Text = "保留这个草稿";
            receive(new { type = "history", chatKey = "shared-a", turns = new[] {
                new { transcript = "我下一步该做什么？", reply = "先画图。" }
            } });
            PetFixtures.Check(messages.Children.Count == 2 && message(1) == "先画图。" && input.Text == "保留这个草稿",
                "Shared snapshot did not replace the provisional turn");
            var read = new { type = "screen-countdown", chatKey = "shared-a", seconds = 3 };
            var forget = new { type = "forget-screen", chatKey = "shared-a" };
            var transient = new { type = "reply", chatKey = "shared-a", ephemeral = true, text = privateText };
            Action beginRead = () => {
                input.Text = "看一下当前窗口";
                Click(send);
                expect("ask");
                receive(read);
                PetFixtures.Check(screenHint.Text.StartsWith("3 秒") && screenBanner.Visibility == Visibility.Visible &&
                    !IsActive && !stopReading.Focusable && !input.CanUndo, "Countdown focus, privacy or visibility");
            };
            beginRead();
            PetFixtures.Render(surface, "pet-countdown-" + petId + ".png", 2);
            UpdateCountdown(screenDeadline - 1900);
            PetFixtures.Check(screenHint.Text.StartsWith("2 秒"), "Skipped second countdown step");
            UpdateCountdown(screenDeadline - 750);
            PetFixtures.Check(screenHint.Text.StartsWith("1 秒"), "Skipped last countdown step");
            Click(stopReading);
            PetFixtures.Check((string)expect("cancel")["chatKey"] == "shared-a" &&
                screenDeadline == 0 && screenBanner.Visibility == Visibility.Collapsed, "Countdown cancel not sent");
            receive(new { type = "reply", chatKey = "shared-a", ephemeral = true, text = "" });
            PetFixtures.Check(messages.Children.Count == 2 && temporary.Count == 0, "Empty reply added a bubble");
            beginRead();
            input.Text = "不同的草稿";
            receive(transient);
            PetFixtures.Check(screenDeadline == 0 && temporary.Count == 1 && messages.Children.Count == 3 &&
                temporary[0].Expires - clock.ElapsedMilliseconds <= 120000, "Missing private reply deadline");
            receive(snapshot);
            PetFixtures.Check(temporary.Count == 1 && messages.Children.Count == 5 && input.Text == "不同的草稿",
                "History replaced a transient turn or draft");
            PetFixtures.Render(surface, "pet-temporary-" + petId + ".png", 2);
            receive(new { type = "forget-screen", chatKey = "old" });
            PetFixtures.Check(temporary.Count == 1, "Wrong leader cleared this private turn");
            beginRead();
            input.Text = "还在编辑中";
            receive(forget);
            PetFixtures.Check(temporary.Count == 0 && screenDeadline > 0 && pendingQuestion != null &&
                messages.Children.Count == 5 && input.Text == "还在编辑中", "Forget erased the next pending read");
            UpdateCountdown(screenDeadline);
            PetFixtures.Check(screenDeadline == 0 && screenHint.Text == "", "Expired countdown stayed visible");
            long sentAt = clock.ElapsedMilliseconds;
            receive(new { type = "reply", chatKey = "shared-a", ephemeral = true, text = privateText, expiresInMs = 11000 });
            long expires = temporary[0].Expires;
            PetFixtures.Check(expires >= sentAt + 11000 && expires <= clock.ElapsedMilliseconds + 11000,
                "Host expiration ignored");
            RemoveTemporary(expires - 1);
            PetFixtures.Check(temporary.Count == 1, "Private turn expired too early");
            RemoveTemporary(expires);
            PetFixtures.Check(temporary.Count == 0 && messages.Children.Count == 4 &&
                message(0) == "我们上次说到哪里？" && input.Text == "还在编辑中", "Expiry erased a normal turn or draft");
            beginRead();
            Click(send);
            expect("cancel");
            PetFixtures.Check(screenDeadline == 0, "Main stop did not end countdown");
            receive(new { type = "reply", chatKey = "shared-a", ephemeral = true, text = "已取消。", expiresInMs = 900000 });
            PetFixtures.Check(temporary[0].Expires <= clock.ElapsedMilliseconds + 120000, "Exceeded privacy timeout");
            beginRead();
            SetChat(false);
            chatEvent(false);
            receive(read);
            receive(transient);
            PetFixtures.Check(screenDeadline == 0 && temporary.Count == 0 && messages.Children.Count == 0 &&
                bubble.Visibility == Visibility.Collapsed && !hint.Text.Contains(privateText), "Collapsed read leaked a reply");
            receive(snapshot);
            receive(new { type = "reply", chatKey = "shared-a", text = privateText });
            PetFixtures.Check(messages.Children.Count == 0 && !hint.Text.Contains(privateText),
                "Collapsed shared conversation retained private text");
            SetChat(true);
            chatEvent(true);
            receive(snapshot);
            beginRead();
            receive(new { type = "clear", chatKey = "shared-a" });
            PetFixtures.Check(screenDeadline == 0 && pendingQuestion == null && messages.Children.Count == 0,
                "Clear did not reset countdown");
            beginRead();
            receive(transient);
            beginRead();
            input.Text = "旧主代理的秘密";
            receive(new { type = "state", sharedChat = true, chatKey = "shared-b", leader = "另一位主代理" });
            chatEvent(true);
            receive(snapshot);
            PetFixtures.Check(messages.Children.Count == 0 && temporary.Count == 0 && screenDeadline == 0 &&
                input.Text == "" && !input.CanUndo && events.Count == 0,
                "Changed chat leaked history, draft or subscription");
            input.Text = "失败重试";
            Click(send);
            expect("ask");
            receive(new { type = "reply", chatKey = "shared-b", text = "生成失败", error = true, retry = true });
            PetFixtures.Check(!busy && messages.Children.Count == 2 && message(1) == "生成失败" && input.Text == "失败重试",
                "Shared error lost or unsent message discarded");
            Click(send);
            expect("ask");
            input.Text = "新草稿";
            receive(new { type = "reply", chatKey = "shared-b", text = "请稍后再发", error = true, retry = true });
            PetFixtures.Check(!busy && input.Text == "新草稿", "Retry overwrote newer input");
            input.Text = "切换前";
            var menu = new ContextMenu();
            AddChatModeOption(menu);
            var option = (MenuItem)menu.Items[0];
            PetFixtures.Check(((string)option.Header).Contains("临时"), "Missing temporary-mode warning");
            option.RaiseEvent(new RoutedEventArgs(MenuItem.ClickEvent));
            var change = expect("sharedChat");
            PetFixtures.Check(sharedChat && !(bool)change["enabled"] && (string)change["chatKey"] == "shared-b",
                "Mode switched before host acknowledgement");
            receive(new { type = "state", sharedChat = false, chatKey = "private" });
            PetFixtures.Check(!sharedChat && input.Text == "" && messages.Children.Count == 0 &&
                clear.Visibility == Visibility.Visible && chatTitle.Text.Contains("临时"), "Failed to restore temporary chat");
            input.Text = "独立问题";
            Click(send);
            PetFixtures.Check((string)expect("ask")["chatKey"] == "private", "Missing independent chat key");
            receive(new { type = "reply", chatKey = "private", text = "独立答复" });
            PetFixtures.Check(clear.IsEnabled && message(1) == "独立答复", "Independent mode failed");
            SetChat(false);
            chatEvent(false);
            PetFixtures.Check(messages.Children.Count == 2 && events.Count == 0, "Temporary session lost on collapse");
        }
    }
}

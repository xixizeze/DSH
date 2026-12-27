using System;
using System.Collections;
using System.Collections.Generic;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Markup;
using System.Windows.Media;
using System.Windows.Media.Effects;
using System.Windows.Threading;

namespace DshPet {
    public sealed partial class PetWindow {
        // The host owns the active conversation. Old hosts that don't send a
        // mode or key retain the original temporary, per-window chat.
        bool sharedChat;
        string chatKey = "", pendingQuestion;
        Border pendingBubble;
        sealed class TemporaryTurn : Border {
            internal long Expires;
            internal int Position;
        }
        readonly List<TemporaryTurn> temporary = new List<TemporaryTurn>();
        long screenDeadline;
        int screenRemaining;
        readonly Border screenBanner = new Border { Visibility = Visibility.Collapsed, Background = Ink("#FFF1D4"),
            CornerRadius = new CornerRadius(12), Padding = new Thickness(10,5,5,5), Margin = new Thickness(12,0,12,8) };
        readonly TextBlock screenHint = new TextBlock { FontSize = 13, Foreground = Ink("#724015"),
            VerticalAlignment = VerticalAlignment.Center, TextWrapping = TextWrapping.Wrap };
        Button stopReading;
        readonly TextBlock chatTitle = new TextBlock { FontSize = 15, FontWeight = FontWeights.SemiBold,
            Foreground = Ink("#123954"), TextTrimming = TextTrimming.CharacterEllipsis };
        readonly StackPanel messages = new StackPanel();
        readonly TextBox input = new TextBox { MaxLength = 2000, AcceptsReturn = true,
            VerticalScrollBarVisibility = ScrollBarVisibility.Auto };
        readonly TextBlock status = new TextBlock { FontSize = 11, Foreground = Ink("#53758A"),
            TextTrimming = TextTrimming.CharacterEllipsis };
        readonly TextBlock placeholder = new TextBlock { Text = "和我说点什么…", IsHitTestVisible = false,
            Foreground = Ink("#728C9E"), VerticalAlignment = VerticalAlignment.Center };
        readonly ScrollViewer history = new ScrollViewer { VerticalScrollBarVisibility = ScrollBarVisibility.Auto,
            HorizontalScrollBarVisibility = ScrollBarVisibility.Disabled };
        readonly TextBlock welcome = new TextBlock { Text = "有什么想和我聊的？", FontSize = 15,
            Foreground = Ink("#49738B"), HorizontalAlignment = HorizontalAlignment.Center,
            VerticalAlignment = VerticalAlignment.Center };
        Button send, clear;

        static SolidColorBrush Ink(string hex) {
            var brush = new SolidColorBrush((Color)ColorConverter.ConvertFromString(hex));
            brush.Freeze();
            return brush;
        }

        static DropShadowEffect Shadow() {
            return new DropShadowEffect { Color = Color.FromRgb(22, 64, 97), ShadowDepth = 3,
                Direction = 270, BlurRadius = 14, Opacity = .22 };
        }

        static readonly ControlTemplate Rounded = (ControlTemplate)XamlReader.Parse(
            @"<ControlTemplate xmlns='http://schemas.microsoft.com/winfx/2006/xaml/presentation'
                TargetType='Button'>
                <Border CornerRadius='11' Background='{TemplateBinding Background}'>
                  <ContentPresenter HorizontalAlignment='Center' VerticalAlignment='Center'/>
                </Border>
              </ControlTemplate>");

        Button IconButton(string glyph, string label, Action action, bool primary = false) {
            var normal = primary ? Ink(accent) : Brushes.Transparent;
            var hover = Ink(primary ? "#055E91" : "#DDF0FC");
            var button = new Button { Content = glyph, ToolTip = label, FontSize = 15,
                FontFamily = new FontFamily("Segoe MDL2 Assets"), Cursor = Cursors.Hand,
                Width = 34, Height = 34, Template = Rounded, Background = normal,
                Foreground = primary ? Brushes.White : Ink("#37637A") };
            button.MouseEnter += delegate { button.Background = hover; };
            button.MouseLeave += delegate { button.Background = normal; };
            button.Click += delegate { action(); };
            return button;
        }

        Border BuildChat() {
            var frame = new Border { CornerRadius = new CornerRadius(21), Background = Ink("#F4FAFF"),
                BorderBrush = Ink("#CCE5F4"), BorderThickness = new Thickness(1), Effect = Shadow() };
            var panel = new DockPanel();
            frame.Child = panel;
            var header = new DockPanel { Margin = new Thickness(15, 13, 10, 11) };
            DockPanel.SetDock(header, Dock.Top);
            panel.Children.Add(header);
            var close = IconButton("\uE711", "收起聊天 (Esc)", () => SetChat(false));
            clear = IconButton("\uE74D", "清空临时聊天", delegate {
                if (!sharedChat) emit(new { type = "clear", chatKey });
            });
            DockPanel.SetDock(close, Dock.Right);
            DockPanel.SetDock(clear, Dock.Right);
            header.Children.Add(close);
            header.Children.Add(clear);
            var avatar = new PetArt(petId) { Width = 40, Height = 40 };
            avatar.FreezeFrame(.47);
            header.Children.Add(new Border { Background = Brushes.White, CornerRadius = new CornerRadius(20),
                Margin = new Thickness(0, 0, 9, 0), Child = avatar });
            var label = new StackPanel();
            label.Children.Add(chatTitle);
            label.Children.Add(status);
            header.Children.Add(label);
            var warning = new DockPanel();
            stopReading = new Button { Content = "停止", ToolTip = "取消本次读屏", FontSize = 13,
                Background = Ink("#94491E"), Foreground = Brushes.White, Cursor = Cursors.Hand,
                Width = 50, Height = 30, Template = Rounded, Focusable = false };
            stopReading.Click += delegate { if (screenDeadline > 0) CancelTurn(); };
            DockPanel.SetDock(stopReading, Dock.Right);
            warning.Children.Add(stopReading);
            warning.Children.Add(screenHint);
            screenBanner.Child = warning;
            DockPanel.SetDock(screenBanner, Dock.Top);
            panel.Children.Add(screenBanner);
            var bar = new Border { Background = Brushes.White, BorderThickness = new Thickness(1),
                BorderBrush = Ink("#C9DFEC"), CornerRadius = new CornerRadius(16),
                Margin = new Thickness(12, 9, 12, 12), Padding = new Thickness(12, 7, 7, 7) };
            DockPanel.SetDock(bar, Dock.Bottom);
            panel.Children.Add(bar);
            var editor = new DockPanel();
            bar.Child = editor;
            send = IconButton("\uE724", "发送", Submit, true);
            DockPanel.SetDock(send, Dock.Right);
            editor.Children.Add(send);
            var field = new Grid { Margin = new Thickness(0, 0, 8, 0) };
            editor.Children.Add(field);
            input.Background = Brushes.Transparent;
            input.BorderThickness = new Thickness(0);
            input.Foreground = Ink("#183F58");
            input.FontSize = 14;
            input.VerticalContentAlignment = VerticalAlignment.Center;
            input.TextWrapping = TextWrapping.Wrap;
            input.MaxHeight = 88;
            input.GotKeyboardFocus += delegate { bar.BorderBrush = Ink("#3199C8"); };
            input.LostKeyboardFocus += delegate { bar.BorderBrush = Ink("#C9DFEC"); };
            input.TextChanged += delegate {
                placeholder.Visibility = input.Text.Length == 0 ? Visibility.Visible : Visibility.Collapsed;
            };
            input.PreviewKeyDown += delegate(object s, KeyEventArgs e) {
                if (e.Key == Key.Enter && Keyboard.Modifiers == ModifierKeys.None) {
                    e.Handled = true;
                    if (!busy) Submit();
                }
            };
            field.Children.Add(input);
            field.Children.Add(placeholder);
            var body = new Grid { Margin = new Thickness(14, 0, 14, 0) };
            body.Children.Add(welcome);
            history.Content = messages;
            body.Children.Add(history);
            panel.Children.Add(body);
            RefreshChat();
            return frame;
        }

        internal void SetChat(bool show) {
            chatting = show;
            replyUntil = 0;
            if (show) Wake();
            if (!show && sharedChat) {
                EndCountdown();
                temporary.Clear();
                messages.Children.Clear();
                pendingQuestion = null;
                pendingBubble = null;
            }
            Dismiss();
            RefreshChat();
            emit(new { type = "chat", open = show, chatKey });
            if (show && IsVisible) {
                Activate();
                Dispatcher.BeginInvoke(DispatcherPriority.Input, new Action(delegate {
                    if (chatting) { input.Focus(); history.ScrollToBottom(); }
                }));
            }
        }

        void Submit() {
            if (!chatting) return;
            if (busy) { CancelTurn(); return; }
            var text = input.Text.Trim();
            if (text == "") { input.Focus(); return; }
            Wake();
            if (sharedChat) ClearEditor();
            else input.Clear();
            var question = AddMessage(text, true, false);
            if (sharedChat) { pendingQuestion = text; pendingBubble = question; }
            busy = true;
            replyUntil = 0;
            RefreshChat();
            emit(new { type = "ask", text, chatKey });
            input.Focus();
        }

        void CancelTurn() {
            EndCountdown();
            if (busy) emit(new { type = "cancel", chatKey });
        }

        void EndCountdown() {
            screenDeadline = screenRemaining = 0;
            screenHint.Text = "";
            screenBanner.Visibility = Visibility.Collapsed;
        }

        // Tick uses the monotonic clock, so a delayed frame skips missed numbers.
        // The host performs the read. This banner never activates the pet window.
        void UpdateCountdown(long now) {
            if (screenDeadline == 0) return;
            if (!busy || !chatting || now >= screenDeadline) { EndCountdown(); return; }
            int remaining = (int)((screenDeadline - now + 999) / 1000);
            if (remaining == screenRemaining) return;
            screenRemaining = remaining;
            screenHint.Text = remaining + " 秒后读前台，请切换窗口";
            screenBanner.Visibility = Visibility.Visible;
        }

        void RemoveTemporary(long now) {
            if (temporary.Count == 0) return;
            int before = temporary.Count;
            for (int i = before - 1; i >= 0; i--) {
                if (temporary[i].Expires > now) continue;
                messages.Children.Remove(temporary[i]);
                temporary.RemoveAt(i);
            }
            if (before != temporary.Count) RefreshChat();
        }

        void ShowTemporary(string text, bool error, int expiresInMs) {
            if (pendingBubble != null) messages.Children.Remove(pendingBubble);
            if (!chatting || !sharedChat || String.IsNullOrWhiteSpace(text) || expiresInMs <= 0) return;
            var body = new StackPanel();
            body.Children.Add(new TextBlock { Text = "不存入对话 · 最多显示 2 分钟", FontSize = 12,
                Foreground = Ink("#546375"), HorizontalAlignment = HorizontalAlignment.Center, TextWrapping = TextWrapping.Wrap });
            if (pendingBubble != null) body.Children.Add(pendingBubble);
            body.Children.Add(MessageBubble(text, false, error));
            var card = new TemporaryTurn { Expires = clock.ElapsedMilliseconds + Math.Min(120000, expiresInMs),
                Child = body, Background = Ink("#E5F0F7"), CornerRadius = new CornerRadius(14),
                Margin = new Thickness(0,5,0,5), Padding = new Thickness(6,9,6,2) };
            temporary.Add(card);
            messages.Children.Add(card);
            history.ScrollToBottom();
        }

        void ResetChat() {
            EndCountdown();
            temporary.Clear();
            busy = false;
            replyUntil = 0;
            pendingQuestion = null;
            pendingBubble = null;
            messages.Children.Clear();
            ClearEditor();
        }

        void ClearEditor() {
            // Undo must not restore expired private prompts or another leader's draft.
            input.IsUndoEnabled = false;
            input.Clear();
            input.IsUndoEnabled = true;
        }

        void ApplyChatState(bool shared, string key) {
            if (sharedChat == shared && chatKey == key) return;
            ResetChat();
            sharedChat = shared;
            chatKey = key;
            // An old open/close event can cross a profile switch. Subscribe
            // again only if this window is still displaying a shared chat.
            if (chatting && sharedChat && chatKey.Length > 0)
                emit(new { type = "chat", open = true, chatKey });
        }

        void ReplaceHistory(Dictionary<string, object> data) {
            if (!sharedChat || !chatting || chatKey.Length == 0 || Value(data, "chatKey", "") != chatKey) return;
            object raw;
            if (!data.TryGetValue("turns", out raw)) return;
            var turns = raw as IList;
            if (turns == null) return;
            // This is a snapshot, not a delta. Leave the editor and its
            // selection intact when a different window finishes a turn.
            foreach (var card in temporary) card.Position = messages.Children.IndexOf(card);
            messages.Children.Clear();
            for (int i = Math.Max(0, turns.Count - 40); i < turns.Count; i++) {
                var turn = turns[i] as Dictionary<string, object>;
                if (turn == null) continue;
                var question = Value(turn, "transcript", "");
                var answer = Value(turn, "reply", "");
                bool interrupted = Value(turn, "interrupted", false);
                if (question.Length > 0) AddMessage(question, true, false, false);
                if (interrupted) answer += "（已中断）";
                if (answer.Length > 0) AddMessage(answer, false, interrupted, false);
            }
            foreach (var card in temporary) messages.Children.Insert(Math.Min(card.Position, messages.Children.Count), card);
            if (pendingQuestion != null) pendingBubble = AddMessage(pendingQuestion, true, false, false);
            history.ScrollToBottom();
            RefreshChat();
        }

        Border MessageBubble(string text, bool self, bool error) {
            var line = new TextBox { Text = text, IsReadOnly = true, IsTabStop = false,
                FontSize = 14, TextWrapping = TextWrapping.Wrap, BorderThickness = new Thickness(0),
                Foreground = self ? Brushes.White : Ink(error ? "#A44229" : "#193C54"),
                Background = Brushes.Transparent, Padding = new Thickness(0) };
            TextBlock.SetLineHeight(line, 22);
            return new Border { Child = line, Padding = new Thickness(10, 7, 10, 8),
                Margin = new Thickness(0, 5, 0, 5), MaxWidth = 265,
                HorizontalAlignment = self ? HorizontalAlignment.Right : HorizontalAlignment.Left,
                Background = self ? Ink(accent) : Ink(error ? "#FFF0E9" : "#FFFFFF"),
                CornerRadius = self ? new CornerRadius(15, 15, 4, 15) : new CornerRadius(15, 15, 15, 4) };
        }

        Border AddMessage(string text, bool self, bool error, bool scroll = true) {
            var block = MessageBubble(text, self, error);
            messages.Children.Add(block);
            // The shared snapshot is already bounded. A pending private turn
            // should not displace ordinary history before it expires.
            if (!sharedChat && messages.Children.Count > 80) messages.Children.RemoveAt(0);
            if (scroll) history.ScrollToBottom();
            return block;
        }

        void RefreshChat() {
            welcome.Visibility = messages.Children.Count == 0 && !busy ? Visibility.Visible : Visibility.Collapsed;
            chatTitle.Text = sharedChat ? "主代理 · 共享并保存" : petName + " · 临时聊天";
            chatTitle.ToolTip = sharedChat ? "和当前主代理共用对话，聊天记录自动保存。" : "本窗口独立聊天，关闭挂件或切换模式后清除。";
            welcome.Text = sharedChat ? "继续和主代理聊聊吧。" : "有什么想和我聊的？";
            clear.Visibility = sharedChat ? Visibility.Collapsed : Visibility.Visible;
            clear.IsEnabled = !sharedChat && !busy && messages.Children.Count > 0;
            clear.Opacity = clear.IsEnabled ? 1 : .4;
            status.Text = chatting && until > 0 ? hint.Text : busy ? "正在思考…" : (leader.Length == 0 ? "随时在这里" : leader)
                + (model.Length == 0 ? "" : "  ·  " + model);
            status.ToolTip = status.Text;
            send.Content = busy ? "\uE71A" : "\uE724";
            send.ToolTip = busy ? "停止生成" : "发送 (Enter) · 换行 (Shift+Enter)";
        }

        void AddChatModeOption(ContextMenu menu) {
            var key = chatKey;
            bool enable = !sharedChat;
            AddOption(menu, enable ? "与主代理共享并保存（清除临时聊天）" : "切换到独立聊天（仅临时）",
                "\uE8F2", delegate {
                    if (chatKey == key && sharedChat != enable)
                        emit(new { type = "sharedChat", enabled = enable, chatKey = key });
                });
        }

        static void AddOption(ContextMenu menu, string title, string glyph, Action action) {
            var item = new MenuItem { Header = title, Padding = new Thickness(8, 7, 14, 7),
                Icon = new TextBlock { Text = glyph, FontFamily = new FontFamily("Segoe MDL2 Assets"),
                    Foreground = Ink("#0A79A4") } };
            item.Click += delegate { action(); };
            menu.Items.Add(item);
        }

        void ShowMenu() {
            pendingTap = 0;
            lastTouch = clock.ElapsedMilliseconds;
            var menu = new ContextMenu { FontFamily = FontFamily, FontSize = 13, Foreground = Ink("#204961"),
                Background = Ink("#F8FCFF"), Padding = new Thickness(5), BorderBrush = Ink("#C3DFEF"),
                Placement = System.Windows.Controls.Primitives.PlacementMode.MousePoint };
            AddOption(menu, chatting ? "收起聊天" : "和" + petName + "聊天", "\uE8BD", () => SetChat(!chatting));
            AddChatModeOption(menu);
            AddOption(menu, trick, "\uE734", Perform);
            if (!calm && CanRelax(true)) {
                // Opening the menu counts as input, which can stop an automatic
                // round before the click. Keep the command tied to its label.
                bool start = gameUntil == 0;
                AddOption(menu, start ? "玩一局接星星" : "收起接星星", "\uE7C1", () => SetGame(start));
            }
            if (petId == "deepseek") {
                AddOption(menu, "转个身", "\uE7AD", TurnAround);
                AddOption(menu, "递杯茶", "\uE8A3", OfferTea);
            }
            AddOption(menu, focus > 0 ? "结束专注" : "专注 25 分钟", "\uE916",
                () => emit(new { type = "focus", enabled = focus <= 0 }));
            AddOption(menu, sleeping ? "唤醒" + petName : "让" + petName + "休息", "\uE708",
                () => emit(new { type = "sleep", enabled = !sleeping }));
            AddOption(menu, Topmost ? "取消置顶" : "始终置顶", Topmost ? "\uE73E" : "\uE718",
                () => emit(new { type = "topmost", enabled = !Topmost }));
            menu.Items.Add(new Separator());
            AddOption(menu, "唤回 DSH", "\uE80F", delegate {
                if (!PetHost.OpenDsh()) Notice("请从任务栏或托盘打开 DSH。", "attention", 5000);
            });
            AddOption(menu, "隐藏" + petName, "\uE738", () => emit(new { type = "hide" }));
            menu.IsOpen = true;
        }
    }
}

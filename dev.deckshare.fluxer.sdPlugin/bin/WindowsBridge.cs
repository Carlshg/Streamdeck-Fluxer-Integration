// Compiled in memory by Windows PowerShell with the desktop .NET Framework.
// Only named controls in an existing Fluxer window are eligible for activation.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Automation;

namespace DeckShare
{
    public static class WindowsBridge
    {
        private delegate bool WindowVisitor(IntPtr hwnd, IntPtr param);
        [DllImport("user32.dll")] private static extern bool EnumWindows(WindowVisitor visitor, IntPtr param);
        [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
        [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr hwnd);
        [DllImport("user32.dll")] private static extern bool IsIconic(IntPtr hwnd);
        [DllImport("user32.dll")] private static extern bool ShowWindowAsync(IntPtr hwnd, int how);
        [DllImport("user32.dll")] private static extern bool SetForegroundWindow(IntPtr hwnd);
        [DllImport("user32.dll")] private static extern IntPtr GetForegroundWindow();
        [DllImport("user32.dll")] private static extern bool PostMessage(IntPtr hwnd, uint message, IntPtr key, IntPtr data);
        [DllImport("user32.dll")] private static extern bool GetGUIThreadInfo(uint threadId, ref GuiInfo info);
        [StructLayout(LayoutKind.Sequential)]
        private struct GuiInfo
        {
            public int size, flags;
            public IntPtr active, focus, capture, menuOwner, moveSize, caret;
            public int left, top, right, bottom;
        }

        private sealed class Item
        {
            internal AutomationElement Element;
            internal string Name, Id;
            internal bool Enabled, Selected;
            internal bool Same(Item other)
            {
                return other != null && Id == other.Id && Name == other.Name && Enabled && other.Enabled;
            }
        }

        private sealed class View
        {
            internal string Kind = "wait", Tab = "", Marker = "";
            internal Item Open, Stop, Manage, MenuStop, Windows, Screens;
            internal List<Item> Rows = new List<Item>();
            internal bool SamePicker(View other)
            {
                return other != null && Kind == "picker" && other.Kind == "picker" &&
                       Marker.Length > 0 && Marker == other.Marker;
            }
        }

        private static IntPtr window;
        private static uint owner;
        private static View last;
        private static Item armed;

        private static readonly Condition Controls = new OrCondition(
            new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Button),
            new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.MenuItem),
            new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.CheckBox),
            new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.TabItem),
            new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.RadioButton));

        private static bool Is(string value, params string[] labels)
        {
            foreach (string label in labels)
                if (String.Equals(value, label, StringComparison.OrdinalIgnoreCase)) return true;
            return false;
        }

        private static string SourceTitle(string name)
        {
            foreach (string prefix in new string[] { "Share screen:", "Share your screen:", "Bildschirm teilen:" })
                if (name.StartsWith(prefix, StringComparison.OrdinalIgnoreCase))
                    return name.Substring(prefix.Length).Trim();
            return "";
        }

        private static Item ReadItem(AutomationElement element, string name, bool isTab)
        {
            Item item = new Item();
            item.Element = element;
            item.Name = name;
            int[] runtime = element.GetRuntimeId();
            if (runtime == null || runtime.Length == 0) throw new ElementNotAvailableException();
            item.Id = String.Join(".", runtime);
            item.Enabled = element.Cached.IsEnabled;
            if (isTab)
            {
                object value = element.GetCachedPropertyValue(SelectionItemPattern.IsSelectedProperty, true);
                if (value is bool) item.Selected = (bool)value;
                else
                {
                    object selection;
                    if (element.TryGetCurrentPattern(SelectionItemPattern.Pattern, out selection))
                        item.Selected = ((SelectionItemPattern)selection).Current.IsSelected;
                }
            }
            return item;
        }

        private static View ReadView(IntPtr hwnd)
        {
            AutomationElement root = AutomationElement.FromHandle(hwnd);
            View view = new View();
            CacheRequest cache = new CacheRequest();
            cache.TreeScope = TreeScope.Element;
            cache.Add(AutomationElement.NameProperty);
            cache.Add(AutomationElement.ControlTypeProperty);
            cache.Add(AutomationElement.IsEnabledProperty);
            cache.Add(AutomationElement.IsOffscreenProperty);
            cache.Add(SelectionItemPattern.IsSelectedProperty);
            AutomationElementCollection nodes;
            using (cache.Activate()) nodes = root.FindAll(TreeScope.Descendants, Controls);
            bool ambiguous = false;
            foreach (AutomationElement e in nodes)
            {
                string name = (e.Cached.Name ?? "").Trim();
                if (name.Length == 0) continue;
                ControlType type = e.Cached.ControlType;
                if (type == ControlType.MenuItem)
                {
                    if (!e.Cached.IsOffscreen && e.Cached.IsEnabled && Is(name, "Stop streaming", "Streaming beenden"))
                        view.MenuStop = ReadItem(e, name, false);
                    continue;
                }
                if (type == ControlType.TabItem || type == ControlType.RadioButton)
                {
                    if (e.Cached.IsOffscreen) continue;
                    if (Is(name, "Applications", "Apps", "Windows", "Anwendungen", "Fenster"))
                    {
                        if (view.Windows != null) ambiguous = true;
                        view.Windows = ReadItem(e, name, true);
                    }
                    else if (Is(name, "Entire screen", "Entire screens", "Screens", "Displays", "Gesamter Bildschirm", "Bildschirme"))
                    {
                        if (view.Screens != null) ambiguous = true;
                        view.Screens = ReadItem(e, name, true);
                    }
                    continue;
                }
                // Off-screen cards may be below the scroll area. They can still be focused by UIA.
                if (type == ControlType.Button && SourceTitle(name).Length > 0)
                    view.Rows.Add(ReadItem(e, name, false));
                else if (!e.Cached.IsOffscreen && e.Cached.IsEnabled)
                {
                    if (Is(name, "Share your screen", "Share screen", "Start screen share", "Bildschirm teilen", "Bildschirm freigeben"))
                        view.Open = ReadItem(e, name, false);
                    if (Is(name, "End screen share", "Stop sharing", "Stop screen share", "Stop sharing your screen", "Bildschirmfreigabe beenden"))
                        view.Stop = ReadItem(e, name, false);
                    if (Is(name, "Configure or end screen share", "Bildschirmfreigabe konfigurieren oder beenden"))
                        view.Manage = ReadItem(e, name, false);
                }
            }
            if (view.Windows != null && view.Screens != null)
            {
                if (ambiguous) return new View { Kind = "ambiguous" };
                view.Kind = "picker";
                view.Marker = view.Windows.Id + "/" + view.Screens.Id;
                if (view.Windows.Selected != view.Screens.Selected)
                    view.Tab = view.Screens.Selected ? "screens" : "windows";
            }
            else if (view.Stop != null || view.Manage != null) view.Kind = "live";
            else if (view.Open != null) view.Kind = "home";
            else if (nodes.Count == 0) view.Kind = "unreadable";
            return view;
        }

        private static bool SameOwner(IntPtr hwnd)
        {
            uint pid;
            return hwnd != IntPtr.Zero && GetWindowThreadProcessId(hwnd, out pid) != 0 && pid == owner;
        }

        private static void BringForward(IntPtr hwnd)
        {
            if (IsIconic(hwnd))
            {
                ShowWindowAsync(hwnd, 9); // SW_RESTORE
                Thread.Sleep(150);
            }
            if (GetForegroundWindow() != hwnd) SetForegroundWindow(hwnd);
        }

        private static View FindWindow()
        {
            HashSet<uint> pids = new HashSet<uint>();
            foreach (string name in new string[] { "Fluxer", "Fluxer Canary", "FluxerCanary", "Fluxer-Canary" })
                foreach (Process proc in Process.GetProcessesByName(name))
                    using (proc) pids.Add((uint)proc.Id);
            if (pids.Count == 0) return new View { Kind = "offline" };

            List<IntPtr> windows = new List<IntPtr>();
            EnumWindows(delegate(IntPtr h, IntPtr ignored) {
                uint pid;
                GetWindowThreadProcessId(h, out pid);
                if (pids.Contains(pid) && IsWindowVisible(h)) windows.Add(h);
                return true;
            }, IntPtr.Zero);
            if (windows.Count == 0) return new View { Kind = "tray" };

            View fallback = new View { Kind = "unreadable" };
            View candidate = null;
            IntPtr target = IntPtr.Zero;
            uint targetPid = 0;
            foreach (IntPtr h in windows)
            {
                try
                {
                    if (IsIconic(h)) BringForward(h);
                    View view = ReadView(h);
                    if (view.Kind == "unreadable") continue;
                    if (view.Kind == "wait") { fallback = view; continue; }
                    uint pid;
                    GetWindowThreadProcessId(h, out pid);
                    if (candidate != null && targetPid != pid) return new View { Kind = "ambiguous" };
                    if (candidate == null || view.Kind == "picker")
                    {
                        target = h;
                        targetPid = pid;
                        candidate = view;
                    }
                }
                catch (ElementNotAvailableException) { }
                catch (InvalidOperationException) { }
                catch (COMException) { }
            }
            if (candidate == null) return fallback;
            window = target;
            owner = targetPid;
            BringForward(window);
            return candidate;
        }

        private static View Scan()
        {
            if (window == IntPtr.Zero) return FindWindow();
            if (!SameOwner(window) || !IsWindowVisible(window)) return new View { Kind = "gone" };
            return ReadView(window);
        }

        private static bool Press(Item item, bool tab)
        {
            object p;
            if (!item.Enabled || !item.Element.Current.IsEnabled || item.Name != (item.Element.Current.Name ?? "").Trim())
                return false;
            if (item.Element.TryGetCurrentPattern(InvokePattern.Pattern, out p))
            {
                ((InvokePattern)p).Invoke();
                return true;
            }
            if (tab && item.Element.TryGetCurrentPattern(SelectionItemPattern.Pattern, out p))
            {
                ((SelectionItemPattern)p).Select();
                return true;
            }
            if (!tab && item.Element.TryGetCurrentPattern(TogglePattern.Pattern, out p))
            {
                ((TogglePattern)p).Toggle();
                return true;
            }
            return false;
        }

        private static Item Match(View current, Item expected)
        {
            if (expected == null || !current.SamePicker(last) || current.Tab != last.Tab ||
                (current.Tab != "screens" && current.Tab != "windows")) return null;
            Item match = null;
            foreach (Item row in current.Rows)
                if (expected.Same(row))
                {
                    if (match != null) return null;
                    match = row;
                }
            return match;
        }

        // Send Escape solely to the focused control of this Fluxer window. Never send global input.
        private static void Dismiss(View current)
        {
            if (!current.SamePicker(last) || GetForegroundWindow() != window || !SameOwner(window)) return;
            uint pid;
            uint thread = GetWindowThreadProcessId(window, out pid);
            GuiInfo info = new GuiInfo();
            info.size = Marshal.SizeOf(typeof(GuiInfo));
            if (!GetGUIThreadInfo(thread, ref info) || info.active != window || !SameOwner(info.focus)) return;
            PostMessage(info.focus, 0x0100, new IntPtr(27), new IntPtr(0x00010001));
            PostMessage(info.focus, 0x0101, new IntPtr(27), new IntPtr(unchecked((int)0xc0010001)));
        }

        private static object Status(string kind) { return new { kind = kind }; }
        private static object RunCommand(string line)
        {
            Item previous = armed;
            armed = null; // Only an immediately preceding, successful focus permits a share.
            if (line == "scan")
            {
                last = Scan();
                List<string> names = new List<string>();
                if (last.Kind == "picker" && last.Tab != "")
                    foreach (Item row in last.Rows) names.Add(SourceTitle(row.Name));
                return new { kind = last.Kind, tab = last.Tab, names = names };
            }
            if (last == null || window == IntPtr.Zero) return Status("changed");
            View now = Scan();
            if (line == "cancel")
            {
                Dismiss(now);
                return Status("done");
            }
            if (line == "open" && last.Kind == "home" && now.Kind == "home" && last.Open.Same(now.Open))
                return Status(Press(now.Open, false) ? "done" : "unsupported");
            if (line == "stop" && last.Kind == "live" && now.Kind == "live")
            {
                if (last.Stop != null && last.Stop.Same(now.Stop))
                    return Status(Press(now.Stop, false) ? "done" : "unsupported");
                // In the sidebar, the live button opens a menu instead of ending the share.
                if (last.Manage == null || !last.Manage.Same(now.Manage)) return Status("changed");
                if (now.MenuStop != null) return Status(Press(now.MenuStop, false) ? "done" : "unsupported");
                if (!Press(now.Manage, false)) return Status("unsupported");
                for (int attempt = 0; attempt < 10; attempt++)
                {
                    Thread.Sleep(100);
                    View menu = Scan();
                    if (menu.Kind == "picker" || menu.Kind == "home") return Status("changed");
                    if (menu.MenuStop != null) return Status(Press(menu.MenuStop, false) ? "done" : "unsupported");
                }
                return Status("unsupported");
            }
            if (!now.SamePicker(last)) return Status("changed");

            if (line == "windows" || line == "screens")
            {
                if (now.Tab == line) return Status("done");
                Item target = line == "screens" ? now.Screens : now.Windows;
                return Status(Press(target, true) ? "done" : "unsupported");
            }
            int index;
            if (line.StartsWith("focus ", StringComparison.Ordinal) &&
                Int32.TryParse(line.Substring(6), NumberStyles.None, CultureInfo.InvariantCulture, out index) &&
                index >= 0 && index < last.Rows.Count)
            {
                Item row = Match(now, last.Rows[index]);
                if (row == null) return Status("changed");
                object scroll;
                try
                {
                    if (row.Element.TryGetCurrentPattern(ScrollItemPattern.Pattern, out scroll))
                        ((ScrollItemPattern)scroll).ScrollIntoView();
                    row.Element.SetFocus();
                }
                catch (InvalidOperationException) { }
                catch (COMException) { }
                armed = row;
                return Status("armed");
            }
            if (line == "share" && previous != null)
            {
                Item row = Match(now, previous);
                if (row == null) return Status("changed");
                return Status(Press(row, false) ? "done" : "unsupported");
            }
            return Status("changed");
        }

        public static void Run()
        {
            JavaScriptSerializer json = new JavaScriptSerializer();
            using (StreamReader input = new StreamReader(Console.OpenStandardInput(), new UTF8Encoding(false)))
            using (StreamWriter output = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false)))
            {
                output.AutoFlush = true;
                string line;
                while ((line = input.ReadLine()) != null)
                {
                    if (line == "quit") return;
                    try { output.WriteLine(json.Serialize(RunCommand(line))); }
                    catch (ElementNotAvailableException) { output.WriteLine(json.Serialize(Status("changed"))); }
                    catch (Exception) { output.WriteLine(json.Serialize(Status("automation"))); }
                }
            }
        }
    }
}

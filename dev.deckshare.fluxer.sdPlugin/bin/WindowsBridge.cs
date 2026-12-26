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
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string className, string title);
        [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
        [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr hwnd);
        [DllImport("user32.dll")] private static extern bool IsIconic(IntPtr hwnd);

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
            internal Item Open, Stop, Manage, MenuStop, Windows, Screens, DismissStart, DismissEnd;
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

        // Chromium stops refreshing a fully covered window after an ordinary launch.
        // For one command, request composition without exposing pixels, taking focus,
        // moving the pointer, or receiving clicks. Only the verified Fluxer HWND is changed.
        private const int Layered = 0x80000, Transparent = 0x20, Topmost = 8;
        private const int Transient = NoActivate | Layered | Transparent;
        private const uint KeepGeometryAndFocus = 0x0001 | 0x0002 | 0x0010 | 0x0200;
        private static readonly IntPtr Promote = new IntPtr(-1), Demote = new IntPtr(-2), Bottom = new IntPtr(1);
        [DllImport("user32.dll")] private static extern IntPtr GetWindow(IntPtr hwnd, uint relation);
        [DllImport("user32.dll")] private static extern bool SetWindowPos(IntPtr hwnd, IntPtr after, int x, int y, int width, int height, uint flags);
        [DllImport("user32.dll")] private static extern bool SetLayeredWindowAttributes(IntPtr hwnd, uint key, byte alpha, uint flags);
        [DllImport("user32.dll")] private static extern bool GetLayeredWindowAttributes(IntPtr hwnd, out uint key, out byte alpha, out uint flags);
        [DllImport("user32.dll")] private static extern void NotifyWinEvent(uint evt, IntPtr hwnd, int obj, int child);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetClassName(IntPtr hwnd, StringBuilder name, int capacity);
        [DllImport("dwmapi.dll")] private static extern int DwmGetWindowAttribute(IntPtr hwnd, uint attribute, out int value, uint size);

        private sealed class CoveredCall : IDisposable
        {
            private readonly IntPtr handle, foreground, predecessor;
            private readonly uint pid;
            private readonly Timer timer;
            private bool changed, raised;

            internal CoveredCall(IntPtr h, uint process)
            {
                handle = h;
                pid = process;
                foreground = GetForegroundWindow();
                predecessor = GetWindow(h, 3); // GW_HWNDPREV
                timer = new Timer(delegate(object state) { Dispose(); }, null, Timeout.Infinite, Timeout.Infinite);
            }

            private bool SameWindow()
            {
                uint current;
                return GetWindowThreadProcessId(handle, out current) != 0 && current == pid;
            }

            private bool Invisible()
            {
                uint key, flags;
                byte alpha;
                return (ReadStyle(handle, ExStyle) & Transient) == Transient &&
                    GetLayeredWindowAttributes(handle, out key, out alpha, out flags) &&
                    (flags & 2) != 0 && alpha == 0;
            }

            private bool Reorder(IntPtr after)
            {
                return SetWindowPos(handle, after, 0, 0, 0, 0, KeepGeometryAndFocus);
            }

            internal bool Prepare()
            {
                int cloaked;
                StringBuilder name = new StringBuilder(128);
                if (foreground == IntPtr.Zero || handle == foreground || predecessor == IntPtr.Zero ||
                    !SameWindow() || !IsWindowVisible(handle) || IsIconic(handle) ||
                    GetWindow(handle, 4) != IntPtr.Zero || // GW_OWNER
                    GetClassName(handle, name, name.Capacity) == 0 ||
                    !name.ToString().StartsWith("Chrome_WidgetWin_", StringComparison.Ordinal) ||
                    DwmGetWindowAttribute(handle, 14, out cloaked, 4) != 0 || cloaked != 0) return false;

                lock (this)
                {
                    int style = ReadStyle(handle, ExStyle);
                    // Preserve existing overlays and custom transparency.
                    if ((style & (Transient | Topmost)) != 0 || GetForegroundWindow() != foreground) return false;
                    timer.Change(2400, Timeout.Infinite);
                    changed = true;
                    WriteStyle(handle, ExStyle, style | Transient);
                    if (!SetLayeredWindowAttributes(handle, 0, 0, 2) || !Invisible() || !SameWindow()) return false;
                    raised = Reorder(Promote);
                    if (!raised) return false;
                    NotifyWinEvent(0x800A, handle, 0, 0); // EVENT_OBJECT_STATECHANGE
                }
                Thread.Sleep(210);
                return Ready(handle);
            }

            internal bool Ready(IntPtr h)
            {
                lock (this)
                {
                    return h == handle && changed && raised && SameWindow() && GetForegroundWindow() == foreground &&
                        (ReadStyle(h, ExStyle) & Topmost) != 0 && Invisible() && !IsIconic(h) && IsWindowVisible(h);
                }
            }

            internal bool AllowAction(IntPtr h)
            {
                lock (this)
                {
                    if (!Ready(h)) return false;
                    timer.Change(2400, Timeout.Infinite);
                    return true;
                }
            }

            public void Dispose()
            {
                lock (this)
                {
                    timer.Dispose();
                    if (!changed) return;
                    changed = false;
                    if (!SameWindow()) return;
                    // Put Fluxer back behind the game before restoring its opacity and input.
                    if (raised)
                    {
                        Reorder(Demote);
                        if (predecessor == IntPtr.Zero || (ReadStyle(predecessor, ExStyle) & Topmost) != 0 ||
                            !Reorder(predecessor) || (ReadStyle(handle, ExStyle) & Topmost) != 0)
                            Reorder(Bottom);
                    }
                    if (!SameWindow()) return;
                    WriteStyle(handle, ExStyle, ReadStyle(handle, ExStyle) & ~Transient);
                    if ((ReadStyle(handle, ExStyle) & Layered) != 0)
                        SetLayeredWindowAttributes(handle, 0, 255, 2);
                    NotifyWinEvent(0x800A, handle, 0, 0);
                }
            }
        }

        private static CoveredCall covered;

        private static void RestoreCall()
        {
            if (covered != null) covered.Dispose();
            covered = null;
        }

        private static bool PrepareCall(IntPtr h, uint pid)
        {
            if (covered != null) return covered.Ready(h);
            if (CanStayInBackground(h)) return true;
            covered = new CoveredCall(h, pid);
            if (covered.Prepare()) return true;
            RestoreCall();
            return false;
        }

        private const string GamingFlag = "--disable-backgrounding-occluded-windows";
        private static readonly Dictionary<uint, bool> gamingProcesses = new Dictionary<uint, bool>();
        [DllImport("user32.dll")] private static extern bool GetWindowRect(IntPtr h, out Bounds bounds);
        [DllImport("user32.dll")] private static extern IntPtr WindowFromPoint(Point point);
        [DllImport("user32.dll")] private static extern IntPtr GetAncestor(IntPtr h, uint flags);
        [StructLayout(LayoutKind.Sequential)] private struct Bounds { public int left, top, right, bottom; }
        [StructLayout(LayoutKind.Sequential)] private struct Point { public int x, y; }

        private static bool CanStayInBackground(IntPtr hwnd)
        {
            if (hwnd == GetForegroundWindow()) return true;
            // Accept direct evidence that part of the call window is exposed, e.g. on monitor 2.
            // These are read-only visibility probes. No pointer movement or clicks.
            Bounds b;
            if (GetWindowRect(hwnd, out b))
            {
                for (int y = 1; y < 6; y += 2)
                    for (int x = 1; x < 6; x += 2)
                    {
                        Point p = new Point { x = b.left + (b.right - b.left) * x / 6,
                                              y = b.top + (b.bottom - b.top) * y / 6 };
                        if (GetAncestor(WindowFromPoint(p), 2) == hwnd) return true;
                    }
            }
            // A covered Electron renderer can stop updating its accessibility tree. Only proceed
            // if this Fluxer process was started with occlusion backgrounding turned off.
            uint pid;
            if (GetWindowThreadProcessId(hwnd, out pid) == 0) return false;
            bool allowed;
            if (gamingProcesses.TryGetValue(pid, out allowed)) return allowed;
            allowed = false;
            try
            {
                using (System.Management.ManagementObject process = new System.Management.ManagementObject(
                       "Win32_Process.Handle='" + pid.ToString(CultureInfo.InvariantCulture) + "'"))
                {
                    string command = process["CommandLine"] as string ?? "";
                    foreach (string arg in command.Split(' ', '\t'))
                        if (arg.Trim('"') == GamingFlag) allowed = true;
                }
            }
            catch (Exception) { allowed = false; }
            gamingProcesses[pid] = allowed;
            return allowed;
        }

        private static View ReadView(IntPtr hwnd, uint pid)
        {
            if (IsIconic(hwnd)) return new View { Kind = "minimized" };
            if (!PrepareCall(hwnd, pid)) return new View { Kind = "setup" };
            View view = ReadControls(hwnd);
            if (view.Kind != "wait" && view.Kind != "unreadable") return view;

            // Electron can expose just its frame menus to a top-level UIA query.
            // Ask the visible web content directly, without activating the window.
            uint parentPid, renderPid;
            IntPtr renderer = FindWindowEx(hwnd, IntPtr.Zero, "Chrome_RenderWidgetHostHWND", null);
            if (renderer == IntPtr.Zero || !IsWindowVisible(renderer) ||
                GetWindowThreadProcessId(hwnd, out parentPid) == 0 ||
                GetWindowThreadProcessId(renderer, out renderPid) == 0 || parentPid != renderPid)
                return view;
            View content = ReadControls(renderer);
            return content.Kind == "unreadable" ? view : content;
        }

        private static View ReadControls(IntPtr hwnd)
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
                // Fluxer's modal focus manager exposes Dismiss controls on either side of the picker.
                if (type == ControlType.Button && Is(name, "Dismiss") && e.Cached.IsEnabled)
                {
                    if (view.Windows == null && view.Screens == null) view.DismissStart = ReadItem(e, name, false);
                    else if (view.Windows != null && view.Screens != null && view.DismissEnd == null)
                        view.DismissEnd = ReadItem(e, name, false);
                    continue;
                }
                // Cards below the scroll area can be invoked directly by accessibility ID.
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

        private static HashSet<uint> FluxerProcesses()
        {
            HashSet<uint> pids = new HashSet<uint>();
            foreach (string name in new string[] { "Fluxer", "Fluxer Canary", "FluxerCanary", "Fluxer-Canary" })
                foreach (Process proc in Process.GetProcessesByName(name))
                    using (proc) pids.Add((uint)proc.Id);
            return pids;
        }

        // Only called by the explicit button in Stream Deck settings. No app is launched.
        private static object GamingShortcut()
        {
            HashSet<uint> pids = FluxerProcesses();
            if (pids.Count == 0) return Status("offline");
            HashSet<uint> visible = new HashSet<uint>();
            EnumWindows(delegate(IntPtr h, IntPtr ignored) {
                uint id;
                GetWindowThreadProcessId(h, out id);
                if (pids.Contains(id) && IsWindowVisible(h)) visible.Add(id);
                return true;
            }, IntPtr.Zero);
            if (visible.Count == 0) return Status("tray");
            if (visible.Count != 1) return Status("ambiguous");
            string exe = null;
            foreach (uint pid in visible)
                using (Process proc = Process.GetProcessById((int)pid))
                    exe = proc.MainModule.FileName;
            if (String.IsNullOrEmpty(exe) || !File.Exists(exe) || !Path.IsPathRooted(exe) ||
                !Is(Path.GetFileName(exe), "Fluxer.exe", "Fluxer Canary.exe", "FluxerCanary.exe", "Fluxer-Canary.exe"))
                return Status("shortcutError");
            string desktop = Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory);
            if (!Directory.Exists(desktop)) return Status("shortcutError");
            string link = Path.Combine(desktop, "Fluxer (DeckShare).lnk");
            if (File.Exists(link)) return Status("shortcutExists");
            // Build the shortcut next to the destination and atomically move it without replacing anything.
            string temp = Path.Combine(desktop, ".deckshare-" + Guid.NewGuid().ToString("N") + ".lnk");
            try
            {
                Type shellType = Type.GetTypeFromProgID("WScript.Shell", true);
                object shell = Activator.CreateInstance(shellType);
                object shortcut = shellType.InvokeMember("CreateShortcut", System.Reflection.BindingFlags.InvokeMethod, null, shell, new object[] {temp});
                var set = System.Reflection.BindingFlags.SetProperty;
                Type type = shortcut.GetType();
                type.InvokeMember("TargetPath", set, null, shortcut, new object[] {exe});
                type.InvokeMember("WorkingDirectory", set, null, shortcut, new object[] {Path.GetDirectoryName(exe)});
                type.InvokeMember("Arguments", set, null, shortcut, new object[] {GamingFlag});
                type.InvokeMember("Save", System.Reflection.BindingFlags.InvokeMethod, null, shortcut, null);
                File.Move(temp, link);
                return Status("shortcutCreated");
            }
            finally
            {
                if (File.Exists(temp)) File.Delete(temp);
            }
        }

        private static View FindWindow()
        {
            HashSet<uint> pids = FluxerProcesses();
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
                    uint pid;
                    if (GetWindowThreadProcessId(h, out pid) == 0 || !pids.Contains(pid)) continue;
                    View view = ReadView(h, pid);
                    if (view.Kind == "unreadable") continue;
                    if (view.Kind == "wait" || view.Kind == "minimized" || view.Kind == "setup") { fallback = view; continue; }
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
                finally { RestoreCall(); }
            }
            if (candidate == null) return fallback;
            window = target;
            owner = targetPid;
            return candidate;
        }

        private static View Scan()
        {
            if (window == IntPtr.Zero) return FindWindow();
            if (!SameOwner(window) || !IsWindowVisible(window)) return new View { Kind = "gone" };
            return ReadView(window, owner);
        }

        // The managed UIA client implicitly focuses controls before invoking them.
        // For writes, use CUIAutomation8 with IUIAutomation2.AutoSetFocus disabled.
        // Slot numbers in these minimal IUnknown interfaces follow UIAutomationClient.h
        // (including the three inherited IUnknown methods). Unused slots are never called.
        [ComImport, Guid("34723aff-0c9d-49d0-9896-7ab52df8cd8a"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface IClient
        {
            void Slot03(); void Slot04(); void Slot05();
            IElement ElementFromHandle(IntPtr hwnd);
            void Slot07(); void Slot08(); void Slot09(); void Slot10(); void Slot11(); void Slot12();
            void Slot13(); void Slot14(); void Slot15(); void Slot16(); void Slot17(); void Slot18();
            void Slot19(); void Slot20(); void Slot21(); void Slot22();
            ICondition CreatePropertyCondition(int property, [MarshalAs(UnmanagedType.Struct)] object value);
            void Slot24(); void Slot25(); void Slot26(); void Slot27(); void Slot28(); void Slot29();
            void Slot30(); void Slot31(); void Slot32(); void Slot33(); void Slot34(); void Slot35();
            void Slot36(); void Slot37(); void Slot38(); void Slot39(); void Slot40(); void Slot41();
            void Slot42(); void Slot43(); void Slot44(); void Slot45(); void Slot46(); void Slot47();
            void Slot48(); void Slot49(); void Slot50(); void Slot51(); void Slot52(); void Slot53();
            void Slot54(); void Slot55(); void Slot56(); void Slot57();
            [return: MarshalAs(UnmanagedType.Bool)] bool ReadAutoSetFocus();
            void WriteAutoSetFocus([MarshalAs(UnmanagedType.Bool)] bool enabled);
        }

        [ComImport, Guid("352ffba8-0973-437c-a61f-f64cafd81df9"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface ICondition { }

        [ComImport, Guid("14314595-b4bc-4055-95f2-58f2e42c9855"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface IElements
        {
            int Count();
            IElement At(int index);
        }

        [ComImport, Guid("d22108aa-8ac5-49a5-837b-37bbb3d7591e"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface IElement
        {
            void Slot03();
            [return: MarshalAs(UnmanagedType.SafeArray, SafeArraySubType = VarEnum.VT_I4)] int[] GetRuntimeId();
            void Slot05();
            IElements FindAll(TreeScope scope, ICondition condition);
            void Slot07(); void Slot08(); void Slot09();
            [return: MarshalAs(UnmanagedType.Struct)] object Property(int id);
            void Slot11(); void Slot12(); void Slot13(); void Slot14(); void Slot15();
            [return: MarshalAs(UnmanagedType.IUnknown)] object Pattern(int id);
        }

        [ComImport, Guid("fb377fbe-8ea6-46d5-9c73-6499642d3059"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface IInvoke { void Invoke(); }

        [ComImport, Guid("a8efa66a-0fda-421a-9194-38021f3578ea"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface ISelection { void Select(); }

        [ComImport, Guid("94cf8058-9b8d-4ab9-8bfd-4cd0a33c8c70"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface IToggle { void Toggle(); }

        private static IClient client;

        private static IElement Target(Item item)
        {
            if (client == null)
            {
                Guid classId = new Guid("e22ad333-b25f-460c-83d0-0581107395c9");
                client = (IClient)Activator.CreateInstance(Type.GetTypeFromCLSID(classId));
                client.WriteAutoSetFocus(false);
            }
            if (client.ReadAutoSetFocus() || !SameOwner(window)) return null;
            // Bind the non-focusing client to the exact control the scanner validated.
            string name = item.Element.Current.Name;
            if (name == null || item.Name != name.Trim()) return null;
            IElement root = client.ElementFromHandle(window);
            ICondition byName = client.CreatePropertyCondition(AutomationElement.NameProperty.Id, name);
            IElements matches = root.FindAll(TreeScope.Descendants, byName);
            int count = matches.Count();
            for (int i = 0; i < count; ++i)
            {
                IElement el = matches.At(i);
                if (String.Join(".", el.GetRuntimeId()) == item.Id &&
                    name == (string)el.Property(AutomationElement.NameProperty.Id) &&
                    (bool)el.Property(AutomationElement.IsEnabledProperty.Id))
                    return el;
            }
            return null;
        }

        private const int ExStyle = -20, NoActivate = 0x08000000;
        [DllImport("user32.dll", EntryPoint = "GetWindowLongW")] private static extern int ReadStyle(IntPtr h, int index);
        [DllImport("user32.dll", EntryPoint = "SetWindowLongW")] private static extern int WriteStyle(IntPtr h, int index, int style);
        [DllImport("user32.dll")] private static extern IntPtr GetForegroundWindow();

        // Electron may activate its window when a web control responds to a UIA action.
        // Set WS_EX_NOACTIVATE for the duration of a background press on this window only.
        // The watchdog bounds the change even if the UIA provider stops responding.
        private sealed class BackgroundPress : IDisposable
        {
            private readonly IntPtr handle;
            private Timer watchdog;
            private bool restore;

            internal BackgroundPress(IntPtr h)
            {
                handle = h;
                if (!SameOwner(handle)) throw new InvalidOperationException();
                if (GetForegroundWindow() == handle) return;
                int style = ReadStyle(handle, ExStyle);
                if ((style & NoActivate) != 0) return;
                watchdog = new Timer(delegate(object state) { Dispose(); }, null, Timeout.Infinite, Timeout.Infinite);
                lock (this)
                {
                    restore = true;
                    watchdog.Change(1800, Timeout.Infinite);
                    WriteStyle(handle, ExStyle, style | NoActivate);
                    if ((ReadStyle(handle, ExStyle) & NoActivate) == 0)
                    {
                        Dispose();
                        throw new InvalidOperationException();
                    }
                }
            }

            public void Dispose()
            {
                lock (this)
                {
                    if (!restore) return;
                    restore = false;
                    watchdog.Dispose();
                    if (!SameOwner(handle)) return;
                    int style = ReadStyle(handle, ExStyle);
                    if ((style & NoActivate) != 0) WriteStyle(handle, ExStyle, style & ~NoActivate);
                }
            }
        }

        private static bool Press(Item item, bool tab)
        {
            if (!SameOwner(window) || IsIconic(window) || !PrepareCall(window, owner)) return false;
            using (new BackgroundPress(window))
            {
                bool sent = PressControl(item, tab);
                if (sent) Thread.Sleep(260); // Let Electron handle its asynchronous accessibility action.
                return sent;
            }
        }

        private static bool PressControl(Item item, bool tab)
        {
            if (!item.Enabled || !item.Element.Current.IsEnabled) return false;
            IElement target = Target(item);
            if (target == null || (covered != null && !covered.AllowAction(window))) return false;
            object p;
            if (item.Element.TryGetCurrentPattern(InvokePattern.Pattern, out p))
                ((IInvoke)target.Pattern(InvokePattern.Pattern.Id)).Invoke();
            else if (tab && item.Element.TryGetCurrentPattern(SelectionItemPattern.Pattern, out p))
                ((ISelection)target.Pattern(SelectionItemPattern.Pattern.Id)).Select();
            else if (!tab && item.Element.TryGetCurrentPattern(TogglePattern.Pattern, out p))
                ((IToggle)target.Pattern(TogglePattern.Pattern.Id)).Toggle();
            else return false;
            return true;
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

        // Never send keystrokes to the desktop. Leave an unfamiliar modal alone.
        private static void Dismiss(View current)
        {
            if (!current.SamePicker(last) || current.DismissStart == null || current.DismissEnd == null ||
                !current.DismissStart.Same(last.DismissStart) || !current.DismissEnd.Same(last.DismissEnd)) return;
            Press(current.DismissEnd, false);
        }

        private static object Status(string kind) { return new { kind = kind }; }
        private static object RunCommand(string line)
        {
            try { return ExecuteCommand(line); }
            finally { RestoreCall(); }
        }

        private static object ExecuteCommand(string line)
        {
            Item previous = armed;
            armed = null; // Only an immediately preceding, successful arm permits a share.
            if (line == "shortcut" && last == null)
            {
                try { return GamingShortcut(); }
                catch (Exception) { return Status("shortcutError"); }
            }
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
            if (now.Kind == "minimized" || now.Kind == "setup") return Status(now.Kind);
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
                for (int attempt = 0; attempt < 20; attempt++)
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
            if (line.StartsWith("arm ", StringComparison.Ordinal) &&
                Int32.TryParse(line.Substring(4), NumberStyles.None, CultureInfo.InvariantCulture, out index) &&
                index >= 0 && index < last.Rows.Count)
            {
                Item row = Match(now, last.Rows[index]);
                if (row == null) return Status("changed");
                // Selection is local to the deck. Leave the user's input and viewport untouched.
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

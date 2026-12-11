// Project Brain launcher (architecture-v4, 8 and Appendix C). A tiny Windows program built on Leon's PC with the compiler that
// ships with Windows (C# 5 only: no string interpolation, no "?.", no expression-bodied members, no "out var", no "nameof").
// Why it exists: Node is a console program, so started from a shortcut it opens a black window. This program has no window at
// all and starts Node with no window.
//
// What it does, by the way it is started:
//   ProjectBrain.exe              start the helper if it does not answer, then open the fixed link in Leon's own Chrome, as a new
//                                 tab (Leon, 6 November 2026: Project Brain opens in Chrome, not in his default browser). Chrome is
//                                 found in the places its installer uses. No profile word is given, so the link lands in his
//                                 normal Chrome window. Only if Chrome is not installed, Windows opens the link in the default
//                                 browser, and the helper is told so (its log gets one line, "browser-fallback").
//   ProjectBrain.exe --helper     start the helper if it does not answer; no window, no message (the Startup shortcut)
//   ProjectBrain.exe --start      as --helper, then the "is running" message
//   ProjectBrain.exe --stop       ask the helper to stop (with the token it keeps in its own folder), then the "stopped" message
//   ProjectBrain.exe --on-top on|off   keep the window in front above other windows, or not (called by the helper)
//
// It never stops a process, never writes a file, never reads an environment variable (it asks Windows for the AppData folder and
// the Program Files folders), and opens only the fixed link. It never passes --test, --port or --dev to the helper. Unit test U25
// reads this file.
//
// A TEST BUILD (QA S3). The unit tests never run the real launcher: they build this same file with /define:PB_TEST into a scratch
// folder and run that copy. In a test build every action that touches the PC (start a program, open a link, ask or stop the
// helper, read a file, show a window or a message box, pin a window) is not compiled in. Each action answers an exit code of its
// own instead (40 to 44 below), so a test can see which action the words on the command line asked for, and nothing real
// happens. Two words exist only in a test build (--plan-open and --chrome-candidates): they print what the real launcher would
// do to open the link (the command line it would run), and do nothing. tools/build-launcher.js refuses to write a test build
// anywhere but the temporary folder.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Net;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Forms;

[assembly: AssemblyTitle("Project Brain")]
[assembly: AssemblyProduct("Project Brain")]
#if PB_TEST
[assembly: AssemblyDescription("TEST BUILD of the Project Brain launcher: it does nothing real")]
#else
[assembly: AssemblyDescription("Starts the Project Brain helper and opens Project Brain")]
#endif
[assembly: AssemblyVersion("1.0.0.0")]

namespace ProjectBrain
{
    internal static class Launcher
    {
        // ---- WORDS (PRD Rule 7): every word Leon reads is in this block. Unit test U8 locks it. ----
        private const string WordsTitle = "Project Brain";
        private const string WordsPortBusy = "Project Brain could not start. Another program is using its connection number (47800). Ask Claude to change it.";
        private const string WordsPortReserved = "Project Brain could not start. Windows has kept its connection number (47800) for something else. Ask Claude to change it.";
        private const string WordsGaveUp = "Project Brain's helper keeps stopping. Ask Claude to look at its log.";
        private const string WordsNoNode = "Project Brain needs Node.js, and it was not found. Ask Claude.";
        private const string WordsStopped = "Project Brain's helper is stopped. Double-click the Project Brain icon to start it again.";
        private const string WordsNotRunning = "Project Brain's helper was not running.";
        private const string WordsStarted = "Project Brain's helper is running.";
        private const string WordsSlow = "Project Brain's helper is taking long to start. Try again in a minute.";
        private const string WordsCouldNotStop = "Project Brain's helper did not stop. Ask Claude to check its log.";
        // ---- END OF WORDS ----

        private const int DefaultPort = 47800;
        private const int AskTimeoutMs = 2000;
        private const int StartWaitMs = 10000;
        private const int StopWaitMs = 5000;
        private const string TitleStart = "Project Brain - ";

        // exit codes: 0 done, 1 not done (for --on-top: no Project Brain window in front), 2 not understood
        private const int ExitDone = 0;
        private const int ExitNotDone = 1;
        private const int ExitUsage = 2;

        // exit codes of a TEST BUILD only: the action that the command line asked for, and nothing else
        private const int TestCodeOpen = 40;
        private const int TestCodeEnsure = 41;
        private const int TestCodeStop = 42;
        private const int TestCodeOnTopOn = 43;
        private const int TestCodeOnTopOff = 44;

        [STAThread]
        private static int Main(string[] args)
        {
#if PB_TEST
            // the two words that exist only in a test build: print the plan, do nothing
            if (args.Length == 3 && args[0] == "--plan-open") return TestPlanOpen(args[1], args[2]);
            if (args.Length == 4 && args[0] == "--chrome-candidates") return TestChromeCandidates(args[1], args[2], args[3]);
#endif
            // started with no word at all (the desktop icon): start the helper if needed, then open the link
            if (args.Length == 0) return Open();
            switch (args[0])
            {
                case "--helper":
                    return EnsureHelper(false);
                case "--start":
                    {
                        int code = EnsureHelper(true);
                        if (code == ExitDone) Say(WordsStarted, MessageBoxIcon.Information);
                        return code;
                    }
                case "--stop":
                    return Stop();
                case "--on-top":
                    if (args.Length == 2 && (args[1] == "on" || args[1] == "off")) return OnTop(args[1] == "on");
                    return ExitUsage;
                default:
                    return ExitUsage;
            }
        }

        private static void Say(string text, MessageBoxIcon icon)
        {
#if !PB_TEST
            MessageBox.Show(text, WordsTitle, MessageBoxButtons.OK, icon);
#endif
        }

        // ---- which browser opens the link ----
        // Leon, 6 November 2026: Project Brain opens in his own Chrome, not in his default browser. These
        // three pieces only decide; they touch nothing, so a test build can run them and print the answer.

        // The fixed link.
        private static string FixedLink(int portNumber)
        {
            return "http://projectbrain.localhost:" + portNumber.ToString(CultureInfo.InvariantCulture) + "/";
        }

        // Where Chrome's own installer puts chrome.exe, in the order they are tried: for all users (Program Files, then the 32-bit
        // Program Files), then for one user (his local AppData folder). It only joins the three folders it is given.
        private static string[] ChromeCandidates(string programFiles, string programFilesX86, string localAppData)
        {
            List<string> found = new List<string>();
            string[] bases = new string[] { programFiles, programFilesX86, localAppData };
            foreach (string folder in bases)
            {
                if (folder == null || folder.Length == 0) continue;
                found.Add(Path.Combine(Path.Combine(Path.Combine(Path.Combine(folder, "Google"), "Chrome"), "Application"), "chrome.exe"));
            }
            return found.ToArray();
        }

        // What to start to open the link. With Chrome found: chrome.exe with the link as its one and only word. No profile word, no
        // user-data-dir, nothing else, so that a running Chrome takes the link as a new tab in its normal window. Without Chrome:
        // the link itself, which Windows hands to the default browser (and the plan says it fell back, so it can be noted).
        private sealed class OpenPlan
        {
            public string FileName;
            public string Arguments;
            public bool UseShellExecute;
            public bool UsedFallback;
        }

        private static OpenPlan PlanOpen(string chromePath, int portNumber)
        {
            OpenPlan plan = new OpenPlan();
            if (chromePath != null)
            {
                plan.FileName = chromePath;
                plan.Arguments = FixedLink(portNumber);
                plan.UseShellExecute = false;
                plan.UsedFallback = false;
            }
            else
            {
                plan.FileName = FixedLink(portNumber);
                plan.Arguments = "";
                plan.UseShellExecute = true;
                plan.UsedFallback = true;
            }
            return plan;
        }

#if PB_TEST
        // Test build only: print the plan for a Chrome path ("-" means none was found) and a port. Nothing is started.
        private static int TestPlanOpen(string chrome, string portText)
        {
            int p;
            if (!int.TryParse(portText, NumberStyles.None, CultureInfo.InvariantCulture, out p)) return ExitUsage;
            OpenPlan plan = PlanOpen(chrome == "-" ? null : chrome, p);
            Console.Out.Write("file=" + plan.FileName + "\nargs=" + plan.Arguments + "\nshell=" + (plan.UseShellExecute ? "yes" : "no") + "\nfallback=" + (plan.UsedFallback ? "yes" : "no") + "\n");
            Console.Out.Flush();
            return TestCodeOpen;
        }

        // Test build only: print the places Chrome is looked for, for the three folders given. Nothing is read.
        private static int TestChromeCandidates(string programFiles, string programFilesX86, string localAppData)
        {
            foreach (string candidate in ChromeCandidates(programFiles == "-" ? "" : programFiles, programFilesX86 == "-" ? "" : programFilesX86, localAppData == "-" ? "" : localAppData))
            {
                Console.Out.Write(candidate + "\n");
            }
            Console.Out.Flush();
            return TestCodeOpen;
        }
#endif

        // The four actions. In a test build each one is only its exit code.

        // The desktop icon: start the helper if needed, then open the fixed link in Leon's Chrome, as a new tab.
        private static int Open()
        {
#if PB_TEST
            return TestCodeOpen;
#else
            Load();
            int code = EnsureHelper(true);
            if (code != ExitDone) return code;
            OpenPlan plan = PlanOpen(FindChrome(), port);
            if (plan.UsedFallback) NoteBrowserFallback(port);
            ProcessStartInfo info = new ProcessStartInfo(plan.FileName);
            info.Arguments = plan.Arguments;
            info.UseShellExecute = plan.UseShellExecute;
            try
            {
                Process.Start(info);
                return ExitDone;
            }
            catch (Exception)
            {
                return ExitNotDone;
            }
#endif
        }

        // Makes sure the helper answers. Returns ExitDone, or an exit code after showing a plain message (when "speak" is true).
        private static int EnsureHelper(bool speak)
        {
#if PB_TEST
            return TestCodeEnsure;
#else
            Load();
            if (HelperAnswers(port)) return ExitDone;
            DateTime launched = DateTime.UtcNow;
            if (node == null || !StartSupervisor(node, root))
            {
                if (speak) Say(WordsNoNode, MessageBoxIcon.Warning);
                return ExitNotDone;
            }
            DateTime end = DateTime.UtcNow.AddMilliseconds(StartWaitMs);
            while (DateTime.UtcNow < end)
            {
                if (HelperAnswers(port)) return ExitDone;
                string state = FreshState(dataDir, launched);
                if (state == "port-busy") { if (speak) Say(WordsPortBusy, MessageBoxIcon.Warning); return ExitNotDone; }
                if (state == "port-reserved") { if (speak) Say(WordsPortReserved, MessageBoxIcon.Warning); return ExitNotDone; }
                if (state == "gave-up") { if (speak) Say(WordsGaveUp, MessageBoxIcon.Warning); return ExitNotDone; }
                Thread.Sleep(200);
            }
            if (speak) Say(WordsSlow, MessageBoxIcon.Information);
            return ExitNotDone;
#endif
        }

        // Stop: send the helper its stop token, wait until it no longer answers, say so. If it still answers, or the token cannot
        // be read, say that too: before, Stop gave up in silence and Leon saw nothing (QA S2).
        private static int Stop()
        {
#if PB_TEST
            return TestCodeStop;
#else
            Load();
            if (!HelperAnswers(port))
            {
                Say(WordsNotRunning, MessageBoxIcon.Information);
                return ExitDone;
            }
            string token;
            try
            {
                token = File.ReadAllText(Path.Combine(Path.Combine(dataDir, "run"), "control-token"), Encoding.UTF8).Trim();
            }
            catch (Exception)
            {
                Say(WordsCouldNotStop, MessageBoxIcon.Warning);
                return ExitNotDone;
            }
            try
            {
                HttpWebRequest request = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:" + port.ToString(CultureInfo.InvariantCulture) + "/control/stop");
                request.Method = "POST";
                request.Timeout = AskTimeoutMs;
                request.Proxy = null;
                request.KeepAlive = false;
                request.ContentLength = 0;
                request.Headers.Add("X-Control-Token", token);
                using (request.GetResponse())
                {
                }
            }
            catch (Exception)
            {
                // the helper may close the connection as it stops: what counts is whether it still answers
            }
            DateTime end = DateTime.UtcNow.AddMilliseconds(StopWaitMs);
            while (DateTime.UtcNow < end)
            {
                if (!HelperAnswers(port)) { Say(WordsStopped, MessageBoxIcon.Information); return ExitDone; }
                Thread.Sleep(200);
            }
            Say(WordsCouldNotStop, MessageBoxIcon.Warning);
            return ExitNotDone;
#endif
        }

        // On top: the window in front is the one Leon has just clicked in. If it is a Project Brain window (its title starts with
        // "Project Brain - "), set it above other windows, or back. In a normal browser this is the whole browser window.
        private static int OnTop(bool on)
        {
#if PB_TEST
            return on ? TestCodeOnTopOn : TestCodeOnTopOff;
#else
            IntPtr front = GetForegroundWindow();
            if (front == IntPtr.Zero) return ExitNotDone;
            StringBuilder title = new StringBuilder(512);
            GetWindowText(front, title, title.Capacity);
            if (!title.ToString().StartsWith(TitleStart, StringComparison.Ordinal)) return ExitNotDone;
            bool done = SetWindowPos(front, on ? HwndTopmost : HwndNoTopmost, 0, 0, 0, 0, SwpNoMove | SwpNoSize | SwpNoActivate);
            return done ? ExitDone : ExitNotDone;
#endif
        }

#if !PB_TEST
        // ---- everything below is the real launcher only: a test build does not contain it ----

        [DllImport("user32.dll")]
        private static extern IntPtr GetForegroundWindow();

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count);

        [DllImport("user32.dll")]
        [return: MarshalAs(UnmanagedType.Bool)]
        private static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int x, int y, int cx, int cy, uint flags);

        private static readonly IntPtr HwndTopmost = new IntPtr(-1);
        private static readonly IntPtr HwndNoTopmost = new IntPtr(-2);
        private const uint SwpNoSize = 0x0001;
        private const uint SwpNoMove = 0x0002;
        private const uint SwpNoActivate = 0x0010;

        private static int port = DefaultPort;
        private static string node = null; // the full path of node.exe, or null when it was not found
        private static string root = null;
        private static string dataDir = null;
        private static bool loaded = false;

        // Finds the project folder, the helper's data folder, the port and Node. Done once, by the first real action.
        private static void Load()
        {
            if (loaded) return;
            loaded = true;
            dataDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "ProjectBrain");
            root = ProjectRoot();
            string configured = null;
            ReadConfig(ref port, ref configured);
            node = FindNode(configured);
        }

        // The project folder is two folders above this program (launcher\bin\ProjectBrain.exe).
        private static string ProjectRoot()
        {
            string baseDir = AppDomain.CurrentDomain.BaseDirectory;
            return Path.GetFullPath(Path.Combine(baseDir, Path.Combine("..", "..")));
        }

        // config.json: { "version": 1, "port": 47800, "node": "<path of node.exe>" }. If it is missing, the defaults are used.
        private static void ReadConfig(ref int portOut, ref string nodeOut)
        {
            try
            {
                string text = File.ReadAllText(Path.Combine(dataDir, "config.json"), Encoding.UTF8);
                Match p = Regex.Match(text, "\"port\"\\s*:\\s*(\\d{4,5})");
                int parsed;
                if (p.Success && int.TryParse(p.Groups[1].Value, NumberStyles.None, CultureInfo.InvariantCulture, out parsed) && parsed >= 1024 && parsed <= 65535) portOut = parsed;
                Match n = Regex.Match(text, "\"node\"\\s*:\\s*\"((?:[^\"\\\\]|\\\\.)*)\"");
                if (n.Success)
                {
                    string path = Regex.Unescape(n.Groups[1].Value);
                    if (path.Length > 0 && path.Length < 520 && Path.IsPathRooted(path) && File.Exists(path)) nodeOut = path;
                }
            }
            catch (Exception)
            {
                // no usable config: the defaults stand
            }
        }

        // Node is found by its full path and never by the bare name "node.exe" (QA M6): Windows looks for a bare name in the
        // launcher's own folder and the folder it was started from before the usual places, so a program put there would run
        // instead. config.json can name Node; otherwise the folders where Node's own installer puts it are tried. Returns null
        // when none of them holds node.exe, and the launcher then says that Node was not found.
        private static string FindNode(string configured)
        {
            if (configured != null) return configured;
            string[] folders = new string[] { Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86) };
            foreach (string folder in folders)
            {
                if (folder == null || folder.Length == 0) continue;
                string candidate = Path.Combine(Path.Combine(folder, "nodejs"), "node.exe");
                if (File.Exists(candidate)) return candidate;
            }
            return null;
        }

        // The first chrome.exe in the places Chrome's installer uses, by its full path, or null when there is none.
        private static string FindChrome()
        {
            string[] candidates = ChromeCandidates(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),
                Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86),
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData));
            foreach (string candidate in candidates)
            {
                if (File.Exists(candidate)) return candidate;
            }
            return null;
        }

        // Chrome was not found, so the link goes to the default browser. Say so where Claude looks: the helper writes one line in
        // its log (the launcher writes no file itself). A best effort: if the helper does not answer, the link is still opened.
        private static void NoteBrowserFallback(int askPort)
        {
            try
            {
                HttpWebRequest request = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:" + askPort.ToString(CultureInfo.InvariantCulture) + "/control/health?browser=default");
                request.Method = "GET";
                request.Timeout = AskTimeoutMs;
                request.ReadWriteTimeout = AskTimeoutMs;
                request.Proxy = null;
                request.KeepAlive = false;
                using (request.GetResponse())
                {
                }
            }
            catch (Exception)
            {
                // nothing to do: the link is still opened
            }
        }

        // Asks the helper on its own port who is there. True only if it is Project Brain's helper.
        private static bool HelperAnswers(int askPort)
        {
            try
            {
                HttpWebRequest request = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:" + askPort.ToString(CultureInfo.InvariantCulture) + "/control/health");
                request.Method = "GET";
                request.Timeout = AskTimeoutMs;
                request.ReadWriteTimeout = AskTimeoutMs;
                request.Proxy = null;
                request.KeepAlive = false;
                using (HttpWebResponse response = (HttpWebResponse)request.GetResponse())
                using (StreamReader reader = new StreamReader(response.GetResponseStream(), Encoding.UTF8))
                {
                    string body = reader.ReadToEnd();
                    return response.StatusCode == HttpStatusCode.OK && body.IndexOf("\"app\":\"project-brain\"", StringComparison.Ordinal) >= 0;
                }
            }
            catch (Exception)
            {
                return false;
            }
        }

        // The state the supervisor wrote in run\status.json, if it was written at or after "notBefore" (so an old note is not believed).
        private static string FreshState(string dataFolder, DateTime notBefore)
        {
            try
            {
                string text = File.ReadAllText(Path.Combine(Path.Combine(dataFolder, "run"), "status.json"), Encoding.UTF8);
                Match state = Regex.Match(text, "\"state\"\\s*:\\s*\"([a-z-]+)\"");
                Match since = Regex.Match(text, "\"since\"\\s*:\\s*\"([^\"]+)\"");
                DateTime when;
                if (!state.Success || !since.Success) return "";
                if (!DateTime.TryParse(since.Groups[1].Value, CultureInfo.InvariantCulture, DateTimeStyles.AdjustToUniversal | DateTimeStyles.AssumeUniversal, out when)) return "";
                return when >= notBefore.AddSeconds(-1) ? state.Groups[1].Value : "";
            }
            catch (Exception)
            {
                return "";
            }
        }

        // Starts Node on the supervisor with no window. The supervisor starts the server and starts it again after a crash.
        private static bool StartSupervisor(string nodePath, string rootPath)
        {
            string supervisor = Path.Combine(Path.Combine(rootPath, "helper"), "supervisor.js");
            if (!File.Exists(supervisor)) return false;
            ProcessStartInfo info = new ProcessStartInfo();
            info.FileName = nodePath;
            info.Arguments = "\"" + supervisor + "\"";
            info.WorkingDirectory = rootPath;
            info.UseShellExecute = false;
            info.CreateNoWindow = true;
            info.WindowStyle = ProcessWindowStyle.Hidden;
            try
            {
                Process.Start(info);
                return true;
            }
            catch (Exception)
            {
                return false;
            }
        }
#endif
    }
}
